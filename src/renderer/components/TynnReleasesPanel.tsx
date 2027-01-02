import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import type { ReleaseKind } from '../../core/release-kind.js';
import { sliceStateLabel } from '../../core/slice-state.js';
import type { LiveState } from '../../core/tynn-board.js';
import type { DecisionItem, PublishedEarlier, PublishedEarlierView, PublishedMarked, Release, ReleaseDecisionView, ReleasesView, TynnPageState, WaitingRelease } from '../../core/tynn-pages.js';
import { inWords, stateInWords } from '../../core/tynn-slice.js';
import { momentDay, plainDay } from '../day.js';
import { ReleaseKindMark } from './ReleaseKindMark.js';
import { LiveMark } from './TynnLiveMark.js';
import { IssueLink, SliceLink } from './TynnOpen.js';

/**
 * THE TYNN TAB'S RELEASES (genie#1295 row R1, workspace-ux 0.8.0 surface `releases`) — tynn.ai's Releases page
 * (Pages/v2/Project/Releases.jsx), natively: the totals, then each release card (number, title, Released, its PR, the
 * date, the description, its Slices by number with their state, "+ n more"); "No releases yet" when there are none. Read only, in Tynn's
 * order. Tynn's text is drawn as text, never as markup.
 */
export interface TynnReleasesPanelProps {
    readonly state: TynnPageState<ReleasesView>;
    readonly live?: LiveState | undefined;
    /** Narrow the page to one kind (null = every kind): the contract's `kind` state (PM GC-3). */
    readonly onKind?: ((kind: ReleaseKind | null) => void) | undefined;
    /** Mark the releases GitHub has published, exactly those shown, and how the last press went (Tynn #1819). */
    readonly onMarkPublished?: ((shown: readonly PublishedEarlier[]) => void) | undefined;
    readonly marking?: PublishedOp | null | undefined;
}
export type PublishedOp = { readonly phase: 'running' } | { readonly phase: 'done'; readonly did: PublishedMarked } | { readonly phase: 'refused'; readonly reason: string };

const KIND_FILTERS: ReadonlyArray<{ id: 'all' | ReleaseKind; label: string }> = [{ id: 'all', label: 'All' }, { id: 'roadmap', label: 'Roadmap' }, { id: 'hotfix', label: 'Hotfix' }];

function KindFilter({ kind, onKind }: { kind: ReleaseKind | null; onKind: (kind: ReleaseKind | null) => void }) {
    return (
        <span role="group" aria-label="Release kind" className="flex items-center gap-0.5 text-[12px]">
            {KIND_FILTERS.map((f) => {
                const on = (f.id === 'all' ? null : f.id) === kind;
                return (
                    <Button key={f.id} variant="ghost" size="sm" type="button" data-releases-kind-filter={f.id} aria-pressed={on}
                        onClick={() => onKind(f.id === 'all' ? null : f.id)}
                        className={`rounded px-1.5 py-0.5 ${on ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)]'}`}>
                        {f.label}
                    </Button>
                );
            })}
        </span>
    );
}

function ItemRow({ item, attr }: { item: DecisionItem; attr: 'data-decision-in' | 'data-decision-not-in' }) {
    return (
        <li {...{ [attr]: item.id }} className="flex items-center gap-2 text-[12px]">
            <span className="min-w-0 flex-1">{item.kind === 'issue' ? <IssueLink id={item.id} number={item.number} title={item.title} /> : <SliceLink id={item.id} number={item.number} title={item.title} />}</span>
            {item.state ? <span className="shrink-0 rounded-full bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] text-[var(--fg-2)]">{stateInWords(item.state)}</span> : null}
        </li>
    );
}

/** The release decision on a waiting release's card: what is IN, what is NOT in, the evidence, and who signs (or signed). */
function Decision({ d }: { d: ReleaseDecisionView }) {
    return (
        <div data-release-decision={d.source} className="flex flex-col gap-2 border-t border-[var(--border-1)] pt-2">
            <div className="grid grid-cols-2 gap-3">
                <section className="flex flex-col gap-1">
                    <h4 className="text-[10px] font-semibold tracking-wide text-[var(--fg-3)] uppercase">{`In (${d.in.length + d.hiddenIn})`}</h4>
                    <ul className="flex flex-col gap-1">{d.in.map((i) => <ItemRow key={i.id} item={i} attr="data-decision-in" />)}</ul>
                    {d.hiddenIn > 0 ? <p data-decision-hidden="in" className="text-[11px] text-[var(--fg-3)]">{`+ ${d.hiddenIn} more`}</p> : null}
                </section>
                <section className="flex flex-col gap-1">
                    <h4 className="text-[10px] font-semibold tracking-wide text-[var(--warning)] uppercase">{`NOT in (${d.notIn.length + d.hiddenNotIn})`}</h4>
                    <ul className="flex flex-col gap-1">{d.notIn.map((i) => <ItemRow key={i.id} item={i} attr="data-decision-not-in" />)}</ul>
                    {d.hiddenNotIn > 0 ? <p data-decision-hidden="not_in" className="text-[11px] text-[var(--fg-3)]">{`+ ${d.hiddenNotIn} more`}</p> : null}
                </section>
            </div>
            {d.evidence.length > 0 ? (
                <ul className="flex flex-col gap-1">
                    {d.evidence.map((e, i) => (
                        <li key={`${e.kind}:${i}`} data-decision-evidence={e.kind} className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-2)]">
                            <span className="font-medium text-[var(--fg-1)]">{inWords(e.kind)}</span>
                            {e.outcome ? <Badge size="sm" color={e.outcome === 'pass' || e.outcome === 'approve' ? 'green' : 'amber'} variant="soft">{inWords(e.outcome)}</Badge> : null}
                            {e.label ? <span>{e.label}</span> : null}
                            {e.commit ? <span className="font-mono text-[var(--fg-3)]">{e.commit.slice(0, 7)}</span> : null}
                            {e.url ? <Button variant="ghost" size="sm" href={e.url} target="_blank" rel="noreferrer" icon="external-link" className="text-[var(--fg-3)] hover:text-[var(--fg-1)]">Open</Button> : null}
                        </li>
                    ))}
                </ul>
            ) : null}
            {/* ONE line says where it stands (GC-3 review): Tynn's own words when it names a problem (they already say what to
                do), else who signed it and when, else "Not signed yet". Signing is tynn.ai's: a direct link to the page. */}
            <div className="flex flex-wrap items-center gap-2">
                <p data-decision-signer="" data-decision-status={d.problem ? 'problem' : d.signed ? 'signed' : 'unsigned'} className={`flex min-w-0 flex-1 items-center gap-1 text-[11px] ${d.problem ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}`}>
                    <Icon name={d.signed && !d.problem ? (d.signedByAgent ? 'bot' : 'check-check') : 'pencil'} size="xs" />
                    {d.problem
                        ?? (d.signed ? `Signed by ${d.signedBy ?? 'the release signer'}${d.signedAt ? ` · ${momentDay(d.signedAt, { year: true })}` : ''}` : 'Not signed yet.')}
                </p>
                {d.signUrl && !(d.signed && d.valid) ? (
                    <Button data-decision-sign-link="" variant="default" size="sm" href={d.signUrl} target="_blank" rel="noreferrer" icon="external-link">Open in Tynn to sign</Button>
                ) : null}
            </div>
        </div>
    );
}

function WaitingCard({ w }: { w: WaitingRelease }) {
    return (
        <div data-release-waiting={w.id} className="flex flex-col gap-2 rounded-lg border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-[var(--bg-1)] p-3">
            <div className="flex flex-wrap items-center gap-2">
                {w.number ? <span className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-2)]">{w.number}</span> : null}
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--fg-1)]">{w.title}</span>
                <ReleaseKindMark release={w.kind === null ? null : { kind: w.kind, colour: null }} />
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--fg-2)]"><Icon name="hourglass" size="xs" /> Waiting for its go</span>
            </div>
            {w.decision ? <Decision d={w.decision} /> : null}
            {w.decisionRefused ? <p data-release-decision-refused="" role="alert" className="rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">{w.decisionRefused}</p> : null}
        </div>
    );
}

function Card({ release: r }: { release: Release }) {
    const shipped = r.releasedAt ? momentDay(r.releasedAt, { year: true }) : plainDay(r.date, { year: true });
    return (
        <div data-release={r.id} className="flex flex-col gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] p-3">
            <div className="flex flex-wrap items-center gap-2">
                {r.number ? <span className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-2)]">{r.number}</span> : null}
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--fg-1)]">{r.title}</span>
                <ReleaseKindMark release={r.kind === null ? null : { kind: r.kind, colour: null }} />
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]"><Icon name="rocket" size="xs" /> Released</span>
                {r.pr ? <span data-release-pr="" className="inline-flex items-center gap-0.5 text-[11px] text-[var(--fg-3)]"><Icon name="git-pull-request" size="xs" />{`#${r.pr}`}</span> : null}
                {shipped ? <span className="text-right text-[11px] text-[var(--fg-3)]"><span className="block text-[9px] tracking-wide uppercase">Released</span>{shipped}</span> : null}
            </div>
            {r.description ? <p className="text-[12px] whitespace-pre-wrap text-[var(--fg-2)]">{r.description}</p> : null}
            {r.top.length > 0 || r.sliceCount > 0 ? (
                <div className="flex flex-col gap-1 border-t border-[var(--border-1)] pt-2">
                    <div className="text-[10px] font-semibold tracking-wide text-[var(--fg-3)] uppercase">{`${r.sliceCount} ${r.sliceCount === 1 ? 'Slice' : 'Slices'} · ${r.slicesAccepted} accepted`}</div>
                    {r.top.map((s) => (
                        <div key={s.id} className="flex items-center gap-2 text-[12px]">
                            <span className="min-w-0 flex-1"><SliceLink id={s.id} number={s.number} title={s.title} /></span>
                            {s.state ? <span data-slice-state={s.state} className="rounded-full bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] text-[var(--fg-2)]">{sliceStateLabel(s.state)}</span> : null}
                        </div>
                    ))}
                    {r.more > 0 ? <div className="text-[11px] text-[var(--fg-3)]">{`+ ${r.more} more ${r.more === 1 ? 'Slice' : 'Slices'}`}</div> : null}
                </div>
            ) : null}
        </div>
    );
}

/** Unfinished releases that GitHub has published, named first and marked by one press: tynn.ai's own card, in its words (Tynn #1812, #1839). */
function Published({ earlier, busy, onMark }: { earlier: PublishedEarlierView; busy: boolean; onMark: TynnReleasesPanelProps['onMarkPublished'] }) {
    const all = earlier.releases;
    if (all.length === 0) return null;
    const one = all.length === 1;
    const there = earlier.canMark && onMark ? all.filter((r) => !r.gone) : [];
    const most = there.length > earlier.atOnce;
    const whole = there.length === all.length;
    const label = most ? `Mark the first ${earlier.atOnce} as released` : there.length === 1 ? 'Mark as released' : `Mark ${whole ? 'all ' : ''}${there.length} as released`;
    const final = there.length === 0 ? '' : ` GitHub has already published ${there.length === 1 ? 'it' : 'them'}, so this ${there.length > 1 && whole && !most ? 'marks all of them and ' : ''}cannot be undone.${most ? ` It marks ${earlier.atOnce} at a time.` : ''}`;
    return (
        <section data-published-earlier="" className="shrink-0 overflow-hidden rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)]">
            <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--border-1)] px-3 py-2.5">
                <div className="min-w-0 flex-1 basis-60">
                    <h2 className="text-[13px] font-semibold text-[var(--fg-1)]">{one ? 'This release is already published on GitHub' : `These ${all.length} releases are already published on GitHub`}</h2>
                    <p className="mt-0.5 text-[12px] text-[var(--fg-2)]">{`Here ${one ? 'it is' : 'they are'} still unfinished.${final} Work that is open in ${one ? 'it' : 'them'} stays open.`}</p>
                </div>
                {there.length > 0 ? <Button type="button" size="sm" color="violet" icon="rocket" data-mark-published="" loading={busy} disabled={busy} className="shrink-0 whitespace-nowrap" onClick={() => onMark?.(there)}>{label}</Button> : null}
            </header>
            <ul className="divide-y divide-[var(--border-1)]">
                {all.map((r) => {
                    const published = `Published ${momentDay(r.at, { year: true })}`;
                    return (
                        <li key={r.id} data-earlier={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                            <span className="shrink-0 rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-2)]">{r.number}</span>
                            <span className="min-w-0 flex-1 basis-40 text-[13px] break-words text-[var(--fg-1)]">{r.title}</span>
                            {r.url ? <Button variant="ghost" size="sm" href={r.url} target="_blank" rel="noreferrer" icon="rocket" iconTrailing="external-link" className="shrink-0 whitespace-nowrap text-[12px]">{published}</Button>
                                : <span className="shrink-0 text-[12px] whitespace-nowrap text-[var(--fg-3)]">{published}</span>}
                            {r.numberedAt ? <p data-numbered-later="" className="flex basis-full items-start gap-1.5 text-[12px] text-[var(--warning)]"><Icon name="triangle-alert" size="xs" className="mt-0.5 shrink-0" />{`${r.numberBefore ? `Its number was changed here from ${r.numberBefore} on` : 'It got its number here on'} ${momentDay(r.numberedAt, { year: true })}, after it was published. Check that it is the same release.`}</p> : null}
                            {r.gone ? <p data-tag-gone="" className="flex basis-full items-start gap-1.5 text-[12px] text-[var(--warning)]"><Icon name="triangle-alert" size="xs" className="mt-0.5 shrink-0" />Its tag is not on GitHub any more, so it cannot be marked from there. It can be released here once its work is finished.</p> : null}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/** What the last press did. It stands beside the card, which is gone when all of them were marked. */
function PublishedSaid({ op }: { op: PublishedOp | null | undefined }) {
    if (!op || op.phase === 'running') return null;
    const { marked, notMarked, left }: PublishedMarked = op.phase === 'done' ? op.did : { marked: [], notMarked: [op.reason], left: 0 };
    const said = [...(marked.length > 0 ? [`Marked as released: ${marked.join(', ')}.`] : []), ...(left > 0 ? [`Press again for the ${left} that ${left === 1 ? 'is' : 'are'} left.`] : [])].join(' ');
    return (
        <>
            {said ? <p data-published-said="" role="status" className="flex shrink-0 items-start gap-1.5 text-[12px] text-[var(--fg-2)]"><Icon name="check" size="xs" className="mt-0.5 shrink-0" />{said}</p> : null}
            {notMarked.length > 0 ? <div data-published-refused="" role="alert" className="flex shrink-0 flex-col gap-1 rounded bg-[var(--warning)]/10 px-2 py-1.5 text-[12px] text-[var(--warning)]">{notMarked.map((why, i) => <span key={i}>{why}</span>)}</div> : null}
        </>
    );
}

export function TynnReleasesPanel({ state, live, onKind, onMarkPublished, marking }: TynnReleasesPanelProps) {
    if (state.state !== 'ready') {
        const line = state.state === 'loading' ? <><Icon name="loader" size="xs" className="animate-spin" /> Reading Tynn…</> : state.state === 'not-linked' ? 'This workspace has no Tynn project.' : state.reason;
        return <p data-tynn-page-state={state.state} className="flex items-center gap-1.5 p-4 text-[12px] text-[var(--fg-3)]">{line}</p>;
    }
    const { view } = state;
    return (
        <div data-tynn-page="releases" className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <div className="flex flex-wrap items-end gap-6">
                <div className="min-w-0 flex-1">
                    <h1 className="text-[18px] font-semibold text-[var(--fg-1)]">Releases</h1>
                    <div className="text-[12px] text-[var(--fg-3)]">Showcase of completed and released work.</div>
                </div>
                <div className="text-center"><div data-releases-total="releases" className="text-[18px] font-semibold text-[var(--fg-1)]">{view.releases.length}</div><div className="text-[10px] text-[var(--fg-3)]">Total releases</div></div>
                <div className="text-center"><div data-releases-total="slices" className="text-[18px] font-semibold text-[var(--fg-1)]">{view.totalSlices}</div><div className="text-[10px] text-[var(--fg-3)]">Slices delivered</div></div>
                <LiveMark live={live} />
            </div>
            {view.published ? <Published earlier={view.published} busy={marking?.phase === 'running'} onMark={onMarkPublished} /> : null}
            <PublishedSaid op={marking} />
            {onKind ? <KindFilter kind={view.kind} onKind={onKind} /> : null}
            {view.waiting.map((w) => <WaitingCard key={w.id} w={w} />)}
            {view.releases.length === 0 ? (
                <div data-releases-state="empty" className="rounded-lg border border-[var(--border-1)] px-6 py-12 text-center">
                    <Icon name="rocket" size="lg" />
                    <h3 className="mt-3 text-[15px] font-semibold text-[var(--fg-1)]">No releases yet</h3>
                    <p className="mt-1 text-[13px] text-[var(--fg-3)]">Releases appear here once you ship them.</p>
                </div>
            ) : view.releases.map((r) => <Card key={r.id} release={r} />)}
        </div>
    );
}
