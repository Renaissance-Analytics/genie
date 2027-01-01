import { Badge, Button, Card, Icon, Progress, Select, Skeleton, Timeline } from '@particle-academy/react-fancy';
import { Fragment, useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { complianceFile } from '../../core/compliance/profile.js';
import type { LeftOut } from '../../core/compliance/report-check.js';
import { FINDING_STATES } from '../../core/compliance/report.js';
import type { ReportControl, ReportView } from '../../core/compliance/report-view.js';
import type { HistoryRow, RunEnd } from '../../core/compliance/runs.js';
import type { Standing } from '../../core/compliance/scope.js';
import type { Guide } from '../../core/compliance/types.js';
import type { ComplianceBridge, GuidesReply, RecordReply, ReportReply, SeenReview } from '../../core/compliance-view.js';
import { useHostRead, useReviews, type Reviews } from '../use-reviews.js';
import { ComplianceForm, TableRows } from './ComplianceTables.js';
import { Failed, MUTED, Reading, ROW, STALE, thumb, WHO, WHO_ICON } from './compliance-parts.js';

/**
 * RUNS, FINDINGS AND GUIDES (Tynn #520), three tabs of the Compliance page (CompliancePage.tsx). Like the first they are the
 * host's: it runs the reviews, reads the reports out of the repo and says what changed.
 *
 * A REPORT IS SOMEBODY'S TEXT: it is a file in a repo. So it is drawn from the findings the host took out of it, as plain text,
 * and never as the Markdown it is. And it is no result: nothing here is green, ticked or counted into a score.
 */
interface Shared {
    readonly bridge: ComplianceBridge | undefined;
    readonly workspaceId: string;
    readonly touch: boolean;
    /** What became of the person's last answer to what waited (CompliancePage.tsx). */
    readonly after?: unknown;
}

const clock = (at: number | string): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** The day and the time, both this machine's. */
const dayAndClock = (at: string): string => { const d = new Date(at), two = (n: number): string => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}, ${clock(at)}`; };
/** A report by its day, wherever it is named: the second of one day has a (2), and so on. */
const dayOf = (id: string, on: string): string => { const n = /\.(\d+)$/.exec(id)?.[1]; return n ? `${on} (${n})` : on; };
const Panel = ({ id, children }: { id: string; children: ReactNode }) => <div data-compliance-panel={id} role="tabpanel" className="flex flex-col gap-4">{children}</div>;
const NotRead = ({ reviews, touch }: { reviews: Reviews; touch: boolean }) => (reviews.read.state === 'failed' ? <Failed data-reviews-failed="" reason={reviews.read.reason} onAgain={reviews.again} touch={touch} /> : <Reading />);

const END_ICON: Readonly<Record<RunEnd['kind'], string>> = { report: 'file-text', answers: 'list-checks', waits: 'pause', no_report: 'circle-alert', stopped: 'square', interrupted: 'circle-alert' };
/** What a person has to do something about, what simply ended, and what is as good as it gets. */
const toneOf = (end: RunEnd): 'waits' | 'over' | 'done' => (end.kind === 'answers' ? (end.waits ? 'waits' : end.not_saved !== undefined ? 'over' : 'done') : end.kind === 'report' ? 'done' : end.kind === 'stopped' ? 'over' : 'waits');
const TONE_COLOR = { waits: 'amber', over: 'zinc', done: 'blue' } as const;
const iconOf = (end: RunEnd): string => (end.kind === 'answers' && end.waits ? END_ICON.waits : END_ICON[end.kind]);
/** Answers that are not in the workspace's file are never said to be given. */
const answersWords = ({ found, waits, not_saved }: Extract<RunEnd, { kind: 'answers' }>): string => {
    if (found === 0) return 'The repo alone answered nothing.';
    const what = found === 1 ? 'the answer to one question' : `the answers to ${found} questions`;
    if (waits) return `The repo shows ${what}. Not saved yet: that waits for a person.`;
    if (not_saved !== undefined) return `The repo showed ${what}. ${not_saved}`;
    return `The repo answered ${found === 1 ? 'one question' : `${found} questions`}.`;
};
const endWords = (end: RunEnd): string | null => {
    switch (end.kind) {
        case 'report': return null;
        case 'answers': return `${answersWords(end)}${end.asked === 0 ? '' : ` Genie asks you ${end.asked === 1 ? 'the other one' : `the other ${end.asked}`}.`}`;
        case 'waits': return 'It ended, and its report waits for a person.';
        case 'stopped': return 'A person stopped it, so there is no report.';
        case 'no_report': case 'interrupted': return end.reason;
    }
};

export function ComplianceRunsTab({ bridge, workspaceId, touch, after, readOnly, onReport, onNavigate }: Shared & { readonly readOnly: boolean; readonly onReport: (id: string) => void; readonly onNavigate?: ((route: string) => void) | undefined }) {
    const reviews = useReviews(bridge, workspaceId, after);
    if (reviews.read.state !== 'ready') return <Panel id="runs"><NotRead reviews={reviews} touch={touch} /></Panel>;
    const { value } = reviews.read;
    return (
        <Panel id="runs">
            {value.reviews.length === 0 ? <p data-reviews-none="" className="text-sm text-[var(--fg-2)]">This Genie brings no review yet.</p> : null}
            {value.reviews.length > 0 && value.agent === null && !readOnly ? (
                <p data-reviews-no-agent="" className="flex items-center gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="bot" size="sm" />An agent does a review, and this workspace has no agent yet.</p>
            ) : null}
            {/* Said once, above them all (Tynn #1551); a window that only looks has no button it could be about. */}
            {value.reviews.length > 0 && !readOnly && value.cannot ? (
                <p data-reviews-cannot="" className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="info" size="sm" className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{value.cannot}</span></p>
            ) : value.reviews.length > 0 && !readOnly && value.instead ? (
                <p data-reviews-by="" className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="bot" size="sm" className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{value.instead}</span></p>
            ) : null}
            {value.reviews.map((r) => <Review key={r.id} review={r} reviews={reviews} agent={readOnly || value.cannot ? null : value.agent} canStop={!readOnly} touch={touch} onReport={onReport} onNavigate={onNavigate} form={{ bridge, workspaceId }} />)}
            {value.unread !== null ? <p data-reports-unread="" className="flex items-center gap-2 text-[13px] text-[var(--warning-text)]"><Icon name="circle-alert" size="sm" />{`Reports are missing here. ${value.unread}`}</p> : null}
            {value.history.length > 0 ? (
                <section className="flex flex-col gap-3">
                    <h2 className="flex items-center gap-2 text-sm font-semibold"><Icon name="history" size="sm" className="text-[var(--fg-2)]" />History</h2>
                    <Timeline animated={false}>
                        {value.history.map((h) => <Timeline.Item key={h.key} date={h.started === null ? h.on : dayAndClock(h.started)} color={TONE_COLOR[toneOf(h.end)]}><Run row={h} touch={touch} onReport={onReport} /></Timeline.Item>)}
                    </Timeline>
                    {value.older > 0 ? <p className={MUTED}>{`${value.older} older not shown.`}</p> : null}
                </section>
            ) : null}
            {value.lost ? <p data-runs-lost="" className={MUTED}>Runs from before that left no report are missing here: Genie could not read what it kept of them.</p> : null}
        </Panel>
    );
}

const ReportButton = ({ id, on, touch, onReport }: { id: string; on: string; touch: boolean; onReport: (id: string) => void }) => (
    <Button size={touch ? 'md' : 'xs'} type="button" icon="file-text" data-action="open-report" onClick={() => onReport(id)} className={thumb(touch)}>{`Report of ${dayOf(id, on)}`}</Button>
);

/** One review: Run, how far it is, or how the last one ended. `agent`: who would do it; null offers no Run. */
function Review({ review, reviews, agent, canStop, touch, onReport, onNavigate, form }: { review: SeenReview; reviews: Reviews; agent: string | null; canStop: boolean; touch: boolean; onReport: (id: string) => void; onNavigate: ((route: string) => void) | undefined; form: { bridge: ComplianceBridge | undefined; workspaceId: string } }) {
    const { id, running, last, report, needs } = review;
    /** What it needs is being filled in. It closes once it runs, and what was typed stays for the next time. */
    const [filling, setFilling] = useState(false);
    const runs = running !== null;
    useEffect(() => { if (runs) setFilling(false); }, [runs]);
    const { busy, refused } = reviews;
    const size = touch ? 'md' : 'sm';
    const pressed = busy?.flow === id ? busy.what : null;
    // Said as things stood when the host answered; once a run ended or began since, it has nothing to do with it.
    const no = refused?.flow === id && (running?.id ?? null) === refused.during ? refused : null;
    // Too late to stop is no failure: how the run ended is right above, or a newer one goes on (Tynn #1201).
    const tooLate = no?.what === 'stop' && (no.over || running === null);
    const ended = running === null && last !== null && last.end.kind !== 'report' ? last.end : null;
    return (
        <Card data-review={id} aria-busy={pressed !== null}>
            <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-48 flex-1">
                        <h2 className="text-[15px] font-medium leading-snug">{review.title}</h2>
                        <p className="text-[13px] text-[var(--fg-2)]">{review.says}</p>
                    </div>
                    {running !== null ? (canStop ? (
                        // A button for each run: a press begun on the one before does not end on the newer.
                        <Button key={running.id} size={size} type="button" icon="square" data-action="stop-review" disabled={busy !== null || running.stopping} loading={pressed === 'stop' || running.stopping} aria-busy={pressed === 'stop' || running.stopping} onClick={() => reviews.stop(id, running.id)} className={thumb(touch)}>{running.stopping ? 'Stopping' : 'Stop'}</Button>
                    ) : null) : agent !== null && needs !== undefined ? (
                        <Button size={size} type="button" icon={needs === 'controls' ? 'list-checks' : 'clipboard-list'} data-action="fill-review" aria-expanded={filling} disabled={busy !== null} onClick={() => setFilling(!filling)} className={thumb(touch)}>{needs === 'controls' ? 'Choose controls' : 'Add the questions'}</Button>
                    ) : agent !== null ? (
                        <Button size={size} type="button" icon={last === null ? 'play' : 'refresh-cw'} data-action="run-review" title={`${agent} looks at the repo, and Genie saves what it found. Nothing else is changed.`} disabled={busy !== null} loading={pressed === 'run'} aria-busy={pressed === 'run'}
                            onClick={() => reviews.run(id)} className={thumb(touch)}>{last === null ? 'Run' : last.end.kind === 'no_report' ? 'Retry' : 'Run again'}</Button>
                    ) : null}
                </div>
                {running !== null ? <Running now={running} title={review.title} /> : null}
                {filling && !runs && agent !== null && needs !== undefined ? (
                    <ComplianceForm {...form} flow={id} needs={needs} touch={touch} agent={agent} busy={busy !== null} running={pressed === 'run'} onRun={(given) => reviews.run(id, given)} />
                ) : null}
                {ended !== null ? (
                    <p data-review-ended={ended.kind} role="status" className={`flex items-start gap-2 text-[13px] ${toneOf(ended) === 'waits' ? 'text-[var(--warning-text)]' : 'text-[var(--fg-2)]'}`}>
                        <Icon name={iconOf(ended)} size="sm" className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{endWords(ended)}</span>
                    </p>
                ) : null}
                {ended?.kind === 'no_report' && ended.fix === 'toolchain' && onNavigate ? (
                    <div><Button size={size} type="button" icon="wrench" data-action="open-toolchain" onClick={() => onNavigate('genie://settings/toolchain')} className={thumb(touch)}>Open Toolchain</Button></div>
                ) : null}
                {no !== null ? <p data-review-refused="" role={tooLate ? 'status' : 'alert'} className={`flex items-start gap-2 text-[13px] ${tooLate ? 'text-[var(--fg-2)]' : 'text-[var(--danger)]'}`}><Icon name={tooLate ? 'info' : 'circle-alert'} size="sm" className="mt-0.5 shrink-0" /><span>{no.reason}</span></p> : null}
                {report !== null ? <div><ReportButton id={report.id} on={report.on} touch={touch} onReport={onReport} /></div> : null}
            </div>
        </Card>
    );
}

function Running({ now, title }: { now: NonNullable<SeenReview['running']>; title: string }) {
    const steps = now.total > 1;
    return (
        <div data-review-running="" className="flex flex-col gap-1.5">
            {steps ? <Progress value={now.done} max={now.total} size="sm" color="blue" aria-label={title} /> : <Progress indeterminate size="sm" color="blue" aria-label={title} />}
            <p aria-live="polite" className={`flex flex-wrap items-center gap-x-2 ${MUTED}`}>
                {steps ? <span>{`Step ${Math.min(now.done + 1, now.total)} of ${now.total}`}</span> : null}
                <span className="flex items-center gap-1"><Icon name="bot" size="xs" />{now.agent}</span>
                <span>{`since ${clock(now.started)}, started by ${WHO[now.by]}`}</span>
            </p>
        </div>
    );
}

function Run({ row, touch, onReport }: { row: HistoryRow; touch: boolean; onReport: (id: string) => void }) {
    const { end } = row, words = endWords(end);
    return (
        <div data-run={row.key} data-run-end={end.kind} className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{row.title}</span>
                {row.by === null ? <span className={MUTED}>came with the repo</span> : <span className={`flex items-center gap-1 ${MUTED}`}><Icon name={WHO_ICON[row.by]} size="xs" />{WHO[row.by]}</span>}
            </p>
            {words === null ? null : <p className="flex items-start gap-1.5 text-[13px] text-[var(--fg-2)]"><Icon name={iconOf(end)} size="xs" className="mt-1 shrink-0" /><span className="min-w-0 break-words">{words}</span></p>}
            {end.kind === 'report' ? <div><ReportButton id={end.report} on={row.on} touch={touch} onReport={onReport} /></div> : null}
        </div>
    );
}

/** `asked`: the report somebody opened; none, the last one. */
export function ComplianceFindingsTab({ bridge, workspaceId, touch, after, asked, onReport, onRuns, onOpenFile }: Shared & { readonly asked: string | null; readonly onReport: (id: string) => void; readonly onRuns: () => void; readonly onOpenFile: ((path: string, line?: number) => void) | undefined }) {
    const reviews = useReviews(bridge, workspaceId, after);
    if (reviews.read.state !== 'ready') return <Panel id="findings"><NotRead reviews={reviews} touch={touch} /></Panel>;
    const reports = reviews.read.value.history.flatMap((h) => (h.end.kind === 'report' ? [{ id: h.end.report, label: `${h.title}, ${dayOf(h.end.report, h.on)}` }] : []));
    const id = asked ?? reports[0]?.id ?? null;
    if (id === null) {
        return (
            <Panel id="findings">
                <div data-findings-none="" className="flex flex-col items-start gap-3">
                    <p className="text-sm text-[var(--fg-2)]">{reviews.read.value.unread ?? 'No report yet. That does not mean that nothing is missing.'}</p>
                    <Button size={touch ? 'md' : 'sm'} type="button" icon="play" data-action="go-to-runs" onClick={onRuns} className={thumb(touch)}>Runs</Button>
                </div>
            </Panel>
        );
    }
    return (
        <Panel id="findings">
            {reports.length > 1 ? <Select aria-label="Report" size={touch ? 'md' : 'sm'} list={reports.map((r) => ({ value: r.id, label: r.label }))} value={id} onValueChange={onReport} className="max-w-sm" /> : null}
            <Report key={id} bridge={bridge} workspaceId={workspaceId} touch={touch} id={id} title={reports.find((r) => r.id === id)?.label ?? id} onOpenFile={onOpenFile} />
        </Panel>
    );
}

function Report({ bridge, workspaceId, touch, id, title, onOpenFile }: Shared & { readonly id: string; readonly title: string; readonly onOpenFile: ((path: string, line?: number) => void) | undefined }) {
    const ask = useCallback(() => bridge!.report(workspaceId, id), [bridge, workspaceId, id]);
    const { read, again } = useHostRead<ReportReply>(bridge ? ask : undefined);
    if (read.state === 'reading') return <Reading />;
    if (read.state === 'failed') {
        return (
            <Failed data-report-failed="" reason={read.reason} onAgain={() => { void again(); }} touch={touch}>
                {onOpenFile ? <OpenFile open={onOpenFile} path={complianceFile(`reports/${id}.md`)} size={touch ? 'md' : 'xs'} icon="file-text" data-action="open-file" className={thumb(touch)}>Open the file</OpenFile> : null}
            </Failed>
        );
    }
    const { view, table, not_looked_at, left_out } = read.value;
    const same = table ? table.rows.every((r) => r.change === 'same') && table.gone.length === 0 : view.controls.every((c) => c.change === 'same') && view.gone.length === 0;
    const gone = table ? table.gone : view.gone.map((c) => c.title), others = table ? table.others : view.others;
    return (
        <article data-report={id} className="flex flex-col gap-3">
            <header className="flex flex-col gap-1">
                <h2 className="text-[15px] font-medium leading-snug">{title}</h2>
                <p className="text-[13px] text-[var(--fg-2)]">{table ? table.says : 'What an agent saw in the repo that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.'}</p>
                {not_looked_at === undefined ? null : <p data-report-not-looked="" className={MUTED}>{not_looked_at}</p>}
                {left_out === undefined ? null : <LeftOutNote left={left_out} touch={touch} onOpenFile={onOpenFile} />}
                {table && !table.compared ? null : <p data-report-since={view.since.state} className={MUTED}>{sinceWords(view.since, same)}</p>}
            </header>
            {table ? <TableRows table={table} touch={touch} /> : view.controls.map((c) => <OneFinding key={c.id} control={c} touch={touch} />)}
            {gone.length > 0 ? <p data-findings-gone="" className="text-[13px] text-[var(--fg-2)]">{`Not in this one any more: ${gone.join('; ')}`}</p> : null}
            {others > 0 ? <p data-findings-others="" className={MUTED}>{`${others} ${others === 1 ? 'control' : 'controls'} in the file ${others === 1 ? 'is' : 'are'} not in this Genie.`}</p> : null}
        </article>
    );
}

/** Shows a file in Genie's Files, at its line. */
function OpenFile({ open, path, line, ...button }: { readonly open: (path: string, line?: number) => void; readonly path: string; readonly line?: number | undefined } & Omit<ComponentProps<typeof Button>, 'onClick' | 'href'>) {
    return <Button type="button" {...button} onClick={() => open(path, line)} />;
}

/** Something to act on: the file it names may hold a real key. */
function LeftOutNote({ left, touch, onOpenFile }: { readonly left: LeftOut; readonly touch: boolean; readonly onOpenFile: ((path: string, line?: number) => void) | undefined }) {
    const place = (at: string): ReactNode => {
        const cut = at.lastIndexOf(':'), line = Number(at.slice(cut + 1)), path = cut > 0 && Number.isInteger(line) ? at.slice(0, cut) : at;
        return onOpenFile ? <OpenFile open={onOpenFile} path={path} line={path === at ? undefined : line} variant="ghost" size="xs" data-action="open-place" className={`${touch ? 'inline-flex min-h-11 items-center' : 'inline h-auto'} break-all p-0 align-baseline text-[13px] text-[var(--accent)] underline`}>{at}</OpenFile> : at;
    };
    return (
        <p data-report-left-out="" role="status" className="flex items-start gap-2 text-[13px] text-[var(--warning-text)]">
            <Icon name="circle-alert" size="sm" className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{left.says}{left.places.map((at, i) => <Fragment key={at}>{i === 0 ? ': ' : ', '}{place(at)}</Fragment>)}{left.more > 0 ? ` and ${left.more} more` : ''}.</span>
        </p>
    );
}

function sinceWords(since: ReportView['since'], same: boolean): string {
    if (since.state === 'first') return 'The first report of this review.';
    const last = dayOf(since.id, since.on);
    if (since.state === 'not_known') return `What changed is not known: the last one, of ${last}, cannot be read.`;
    return same ? `Nothing changed since the last one, of ${last}.` : `Compared with the last one, of ${last}.`;
}

const LISTS = [['gaps', 'Gaps seen'], ['seen', 'Seen'], ['missing', 'Looked for, not found in the repo'], ['ask', 'Ask a person']] as const;

function OneFinding({ control: c, touch }: { control: ReportControl; touch: boolean }) {
    // With nothing to compare it with, every control would be open: then only a gap is.
    const [open, setOpen] = useState(c.change === null ? c.state === 'gap' : c.change !== 'same');
    const mark = c.change === 'new' ? 'New' : c.change === 'changed' ? 'Changed' : null;
    return (
        <Card data-finding={c.id} data-change={c.change ?? undefined} padding="sm">
            <div className="flex flex-col gap-2">
                <Button size="sm" variant="ghost" labelClassName="contents" type="button" data-action="toggle-finding" aria-expanded={open} onClick={() => setOpen(!open)} className={`${ROW} ${thumb(touch)}`}>
                    <Icon name={open ? 'chevron-down' : 'chevron-right'} size="xs" className="shrink-0 text-[var(--fg-3)]" />
                    <span className="min-w-0 text-sm font-medium">{c.title}</span>
                    {mark !== null ? <Badge size="sm" variant="soft" color="blue">{mark}</Badge> : null}
                </Button>
                <p className="flex flex-wrap items-center gap-1.5 pl-6 text-[13px] text-[var(--fg-2)]">
                    {c.was !== null ? <><span className="text-[var(--fg-3)]">{FINDING_STATES[c.was]}</span><Icon name="arrow-right" size="xs" className="text-[var(--fg-3)]" /></> : null}
                    <span>{FINDING_STATES[c.state]}</span>
                </p>
                {open ? (
                    <div className="flex flex-col gap-2 pl-6 text-[13px]">
                        {LISTS.map(([key, label]) => (c[key].length === 0 ? null : (
                            <div key={key}>
                                <p className="font-medium">{label}</p>
                                <ul className="flex list-disc flex-col gap-0.5 pl-4">{c[key].map((text, i) => <li key={i} className="break-words">{text}</li>)}</ul>
                            </div>
                        )))}
                        {c.left_out > 0 ? <p className={MUTED}>{`${c.left_out} ${c.left_out === 1 ? 'line' : 'lines'} in the file ${c.left_out === 1 ? 'is' : 'are'} not Genie's and not shown.`}</p> : null}
                        {c.may_be_out_of_date ? <p className="flex items-center gap-1 text-xs text-[var(--warning-text)]"><Icon name="clock" size="xs" />{STALE}</p> : null}
                    </div>
                ) : null}
            </div>
        </Card>
    );
}

export function ComplianceGuidesTab({ bridge, workspaceId, touch }: Shared) {
    const [opened, setOpened] = useState<string | null>(null);
    const ask = useCallback(() => bridge!.guides(workspaceId), [bridge, workspaceId]);
    const { read, again } = useHostRead<GuidesReply>(bridge ? ask : undefined);
    if (read.state === 'reading') return <Panel id="guides"><Reading /></Panel>;
    if (read.state === 'failed') return <Panel id="guides"><Failed data-guides-failed="" reason={read.reason} onAgain={() => { void again(); }} touch={touch} /></Panel>;
    if (opened !== null) return <Panel id="guides"><OneGuide key={opened} bridge={bridge} workspaceId={workspaceId} touch={touch} id={opened} onBack={() => setOpened(null)} /></Panel>;
    return (
        <Panel id="guides">
            {read.value.guides.map((g) => (
                <Card key={g.id} data-guide={g.id} padding="sm">
                    <Button size="sm" variant="ghost" labelClassName="contents" type="button" data-action="open-guide" onClick={() => setOpened(g.id)} className={`${ROW} ${thumb(touch)}`}>
                        <Icon name="book-open" size="sm" className="shrink-0 text-[var(--fg-2)]" />
                        <span className="flex min-w-0 flex-1 flex-col">
                            <span className="text-sm font-medium">{g.title}</span>
                            <span className="text-[13px] font-normal text-[var(--fg-2)]">{g.when}</span>
                            {g.may_be_out_of_date ? <span className="text-xs text-[var(--warning-text)]">{STALE}</span> : null}
                        </span>
                        <Icon name="chevron-right" size="xs" className="shrink-0 text-[var(--fg-3)]" />
                    </Button>
                </Card>
            ))}
        </Panel>
    );
}

const STANDING: Readonly<Record<Standing, { readonly icon: string; readonly says: string }>> = { applies: { icon: 'circle-dot', says: 'Applies' }, does_not_apply: { icon: 'circle-slash', says: 'Doesn\'t apply' }, unresolved: { icon: 'circle-help', says: 'Unresolved' } };

function OneGuide({ bridge, workspaceId, touch, id, onBack }: Shared & { readonly id: string; readonly onBack: () => void }) {
    const ask = useCallback(() => bridge!.record(workspaceId, id), [bridge, workspaceId, id]);
    const { read, again } = useHostRead<RecordReply>(bridge ? ask : undefined);
    const back = <div><Button size={touch ? 'md' : 'xs'} variant="ghost" type="button" icon="arrow-left" data-action="all-guides" onClick={onBack} className={thumb(touch)}>All guides</Button></div>;
    if (read.state === 'reading') return <>{back}<Reading /></>;
    if (read.state === 'failed') return <>{back}<Failed data-guide-failed="" reason={read.reason} onAgain={() => { void again(); }} touch={touch} /></>;
    const guide = read.value.record as Guide, names = new Map<string, (typeof read.value.names)[number]>(read.value.names.map((n) => [n.id, n]));
    return (
        <>
            {back}
            <header className="flex flex-col gap-1">
                <h2 className="text-[15px] font-medium leading-snug">{guide.title}</h2>
                <p className="text-[13px] text-[var(--fg-2)]">{guide.when}</p>
                <p className={MUTED}>{`Checked ${read.value.as_of}${read.value.may_be_out_of_date ? `. ${STALE}.` : ''}`}</p>
            </header>
            <ol className="flex flex-col gap-3">
                {guide.steps.map((s, i) => (
                    <li key={s.title}>
                        <Card data-guide-step={i + 1} padding="sm">
                            <div className="flex flex-col gap-2">
                                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                    <span className="text-[var(--fg-3)]">{i + 1}</span><span>{s.title}</span>
                                    {s.needs_your_go ? <span data-needs-go=""><Badge size="sm" variant="soft" color="amber">Needs your go</Badge></span> : null}
                                </p>
                                <p className="text-[13px]">{s.text}</p>
                                {s.refs.map((ref) => { const n = names.get(ref); return n ? <Named key={ref} bridge={bridge} workspaceId={workspaceId} touch={touch} id={n.id} title={n.title} standing={n.standing} /> : null; })}
                            </div>
                        </Card>
                    </li>
                ))}
            </ol>
        </>
    );
}

/** An obligation or a control that a step needs: how it stands here, and what it is when opened. */
function Named({ bridge, workspaceId, touch, id, title, standing }: Shared & { readonly id: string; readonly title: string; readonly standing: Standing }) {
    const [open, setOpen] = useState(false);
    const [read, setRead] = useState<RecordReply | null>(null);
    useEffect(() => {
        if (!open || !bridge) return;
        let live = true;
        void bridge.record(workspaceId, id).catch((error: unknown): RecordReply => ({ ok: false, reason: error instanceof Error ? error.message : String(error) })).then((r) => { if (live) setRead(r); });
        return () => { live = false; };
    }, [open, bridge, workspaceId, id]);
    const { icon, says } = STANDING[standing];
    return (
        <div data-guide-ref={id} data-standing={standing} className="flex flex-col gap-1">
            <Button size="sm" variant="ghost" labelClassName="contents" type="button" data-action="toggle-named" aria-expanded={open} onClick={() => setOpen(!open)} className={`${ROW} ${thumb(touch)}`}>
                <Icon name={open ? 'chevron-down' : 'chevron-right'} size="xs" className="shrink-0 text-[var(--fg-3)]" />
                <span className="min-w-0 text-[13px] font-normal">{title}</span>
                <span className={`ml-auto flex shrink-0 items-center gap-1 ${MUTED}`}><Icon name={icon} size="xs" />{says}</span>
            </Button>
            {!open ? null : read === null ? <Skeleton shape="text" width="60%" /> : <p className={`pl-6 text-[13px] ${read.ok ? 'text-[var(--fg-2)]' : 'text-[var(--danger)]'}`}>{read.ok ? whatItIs(read.record) : read.reason}</p>}
        </div>
    );
}

const whatItIs = (record: Extract<RecordReply, { ok: true }>['record']): string => ('summary' in record ? record.summary : 'implementation' in record ? record.implementation : record.title);
