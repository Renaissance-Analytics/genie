import { Icon, Sidebar } from '@particle-academy/react-fancy';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { readBoardChoice, writeBoardChoice, type BoardOp, type LiveState } from '../../core/tynn-board.js';
import type { ReleaseKind } from '../../core/release-kind.js';
import type { ActOutcome } from '../features.js';
import { MARK_PUBLISHED, markPublishedBody, PageFollower, readTynnSection, writeTynnSection, TYNN_FIRST_SECTION, TYNN_SECTIONS, type HomeView, type PublishedEarlier, type ReleasesView, type TynnPageActionInput, type TynnPageQuery, type TynnPageState, type TynnSectionId, type TynnTabHost } from '../../core/tynn-pages.js';
import { FormsOfWorkspace, wasSaved, whenDeleted } from '../kept-forms.js';
import { deviceStore } from '../device-store.js';
import { useReleaseList } from '../release-list.js';
import { TynnBoardTab } from './TynnBoardPanel.js';
import { TynnFeaturesPanel } from './TynnFeaturesPanel.js';
import { TynnHomePanel } from './TynnHomePanel.js';
import type { FeaturesView } from '../../core/tynn-features.js';
import { TynnReleasesPanel, type PublishedOp } from './TynnReleasesPanel.js';
import { TynnSpikesPanel, type SpikeDecideOp } from './TynnSpikesPanel.js';
import type { SpikesView } from '../../core/tynn-spikes.js';
import { TynnRulesPanel, type RulesOp } from './TynnRulesPanel.js';
import type { RulesView } from '../../core/tynn-rules.js';
import { TynnIssuesTab } from './TynnIssuesPanel.js';
import { tooOldSaidByOldHost, type TynnTooOld } from '../../core/tynn-too-old.js';
import { TynnTooOldContext, TynnTooOldNotice } from './TynnTooOldNotice.js';
import type { TynnIssuesHost } from '../../core/tynn-issues.js';
import type { TynnUpdateControls } from '../../core/tynn-update-notice.js';
import { guardMismatch, TynnMismatchNotice, type TynnMismatchShown } from './TynnMismatchNotice.js';

/**
 * THE TYNN TAB (genie#1295): tynn.ai's workspace for the workspace's own project — its pages in tynn.ai's order with
 * tynn.ai's icons, and no user menu or project picker (the owner: "full parity … minus the user and project menus").
 * The board keeps its own tab component (TynnBoardPanel.tsx); each other page has its own panel, read through the host's
 * `page` door. A page joins the nav (core/tynn-pages.ts TYNN_SECTIONS) when it is built.
 */

/** The page nav: an icon per page, named for a screen reader (the owner: icons over words). */
export function TynnSectionNav({ current, onSection, offered }: { current: TynnSectionId; onSection: (id: TynnSectionId) => void; offered?: readonly TynnSectionId[] }) {
    return (
        <Sidebar embedded collapsed className="w-auto shrink-0 border-b border-[var(--border-1)]">
            <nav aria-label="Tynn" className="flex items-center gap-0.5 px-2 py-1">
                {TYNN_SECTIONS.filter((s) => offered === undefined || offered.includes(s.id)).map((s) => {
                    const on = s.id === current;
                    return (
                        <Sidebar.Item
                            key={s.id}
                            data-tynn-section={s.id}
                            aria-label={s.label}
                            active={on}
                            icon={<Icon name={s.icon} size="sm" />}
                            onClick={() => onSection(s.id)}
                            className={`size-8 shrink-0 rounded-md p-1.5 ${on ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]'}`}
                        >
                            {s.label}
                        </Sidebar.Item>
                    );
                })}
            </nav>
        </Sidebar>
    );
}

/** Releases: read only, through the host's page door, live on the board's rings (one read per burst). */
/**
 * Home: Dashboard or Details, with the range and version as its query, read through the host's page door and live on the
 * board's rings (one read per burst). A Details save says running, then saved (the view becomes Tynn's answer), or Tynn's
 * reason with Retry.
 */
export function TynnHomeTab({ workspaceId, host }: { workspaceId: string; host: TynnTabHost }) {
    const [query, setQuery] = useState<TynnPageQuery>({});
    // Kept with what was chosen on the board: whether shipped releases are offered is one wish (Tynn #1815).
    const [shipped, setShipped] = useState(() => readBoardChoice(deviceStore(), workspaceId).shipped);
    const offerShipped = (on: boolean) => { setShipped(on); writeBoardChoice(deviceStore(), workspaceId, { ...readBoardChoice(deviceStore(), workspaceId), shipped: on }); };
    const { releases, unread, load } = useReleaseList(host, workspaceId);
    useEffect(() => { void load(); }, [load]);
    const [state, setState] = useState<TynnPageState<HomeView>>({ state: 'loading' });
    const [op, setOp] = useState<BoardOp | null>(null);
    const [lastInput, setLastInput] = useState<TynnPageActionInput | null>(null);
    const [live, setLive] = useState<LiveState | undefined>(undefined);
    const queryRef = useRef(query);
    queryRef.current = query;
    const read = useCallback(async () => {
        if (!host.page) { setState({ state: 'error', reason: 'This Genie cannot read Tynn\'s Home.' }); return; }
        const r = await host.page(workspaceId, 'home', queryRef.current);
        if (r.ok && r.page === 'home') setState({ state: 'ready', view: r.view });
        else if (r.ok) setState({ state: 'error', reason: 'Tynn answered with a different workspace page.' });
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId]);
    useEffect(() => { void read(); }, [read, query]);
    useEffect(() => {
        const { watch } = host;
        if (!watch) return undefined;
        const follower = new PageFollower({ read, schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } });
        const stop = watch(workspaceId, (signal) => {
            if ('state' in signal) setLive(signal.state);
            else follower.ring();
        });
        return () => { stop(); follower.stop(); setLive(undefined); };
    }, [host, workspaceId, read]);
    const save = async (input: TynnPageActionInput): Promise<ActOutcome> => {
        setLastInput(input);
        if (!host.pageAct) { setOp({ action: input.action, phase: 'failed', reason: 'This Genie cannot save to Tynn here.' }); return { ok: false, reason: 'This Genie cannot save to Tynn here.' }; }
        setOp({ action: input.action, phase: 'running' });
        const r = await host.pageAct(workspaceId, input);
        if (r.ok && r.page === 'home') {
            setState({ state: 'ready', view: r.view });
            setOp({ action: input.action, phase: 'done' });
            return { ok: true };
        }
        if (r.ok) setOp({ action: input.action, phase: 'failed', reason: 'Tynn answered with a different workspace page.' });
        else if (r.state === 'not-linked' || r.state === 'signed-out') { setOp(null); setState(r.state === 'not-linked' ? { state: 'not-linked' } : { state: 'signed-out', reason: r.reason }); }
        else setOp({ action: input.action, phase: 'failed', reason: r.reason });
        return { ok: false, reason: r.ok ? 'Tynn answered with a different workspace page.' : r.reason };
    };
    const shown: TynnPageState<HomeView> = state.state === 'ready' ? { ...state, op } : state;
    return (
        <TynnHomePanel
            state={shown}
            onQuery={(q) => { setOp(null); setQuery(q); }}
            onSave={save}
            onRetry={lastInput ? () => { void save(lastInput); } : undefined}
            live={live}
            shipped={shipped}
            onShipped={offerShipped}
            releases={Array.isArray(releases) && releases.length > 0 ? releases : null}
            releasesUnread={unread}
            onLoadReleases={load}
        />
    );
}

/**
 * Features (row F1): the page read whole through the host's page door, live on the page's own channel (one read per
 * burst), and its writes through the page-write door. A write answers its row, so the page is read again after it; it
 * says running, then done, or Tynn's reason with Retry.
 */
export function TynnFeaturesTab({ workspaceId, host }: { workspaceId: string; host: TynnTabHost }) {
    const [state, setState] = useState<TynnPageState<FeaturesView>>({ state: 'loading' });
    const [op, setOp] = useState<BoardOp | null>(null);
    const [lastInput, setLastInput] = useState<TynnPageActionInput | null>(null);
    const [live, setLive] = useState<LiveState | undefined>(undefined);
    const read = useCallback(async () => {
        if (!host.page) { setState({ state: 'error', reason: 'This Genie cannot read Tynn\'s Features page.' }); return; }
        const r = await host.page(workspaceId, 'features', {});
        if (r.ok && r.page === 'features') setState({ state: 'ready', view: r.view });
        else if (r.ok) setState({ state: 'error', reason: 'Tynn answered with a different workspace page.' });
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId]);
    useEffect(() => { void read(); }, [read]);
    useEffect(() => {
        const { featuresWatch } = host;
        if (!featuresWatch) return undefined;
        const follower = new PageFollower({ read, schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } });
        const stop = featuresWatch(workspaceId, (signal) => {
            if ('state' in signal) setLive(signal.state);
            else follower.ring();
        });
        return () => { stop(); follower.stop(); setLive(undefined); };
    }, [host, workspaceId, read]);
    const act = async (input: TynnPageActionInput) => {
        setLastInput(input);
        if (!host.pageAct) { setOp({ action: input.action, phase: 'failed', reason: 'This Genie cannot write to Tynn here.' }); return; }
        setOp({ action: input.action, phase: 'running' });
        const gone = input.action.endsWith('.delete') && input.id ? whenDeleted({ record: input.id }) : null;
        const r = await host.pageAct(workspaceId, input);
        if (r.ok) {
            wasSaved(input);
            gone?.();
            await read();
            setOp({ action: input.action, phase: 'done' });
        } else if (r.state === 'not-linked' || r.state === 'signed-out') { setOp(null); setState(r.state === 'not-linked' ? { state: 'not-linked' } : { state: 'signed-out', reason: r.reason }); }
        else setOp({ action: input.action, phase: 'failed', reason: r.reason });
    };
    const shown: TynnPageState<FeaturesView> = state.state === 'ready' ? { ...state, op } : state;
    return <TynnFeaturesPanel state={shown} onAct={(input) => { void act(input); }} onRetry={lastInput ? () => { void act(lastInput); } : undefined} live={live} />;
}

export function TynnReleasesTab({ workspaceId, host }: { workspaceId: string; host: TynnTabHost }) {
    const [state, setState] = useState<TynnPageState<ReleasesView>>({ state: 'loading' });
    const [live, setLive] = useState<LiveState | undefined>(undefined);
    // The kind the page is narrowed to (PM GC-3): Tynn is asked for that kind's releases only.
    const [kind, setKind] = useState<ReleaseKind | null>(null);
    const read = useCallback(async () => {
        if (!host.page) { setState({ state: 'error', reason: 'This Genie cannot read Tynn\'s Releases page.' }); return; }
        const r = await host.page(workspaceId, 'releases', kind === null ? {} : { kind });
        if (r.ok && r.page === 'releases') setState({ state: 'ready', view: r.view });
        else if (r.ok) setState({ state: 'error', reason: 'Tynn answered with a different workspace page.' });
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId, kind]);
    useEffect(() => { void read(); }, [read]);
    useEffect(() => {
        const { watch } = host;
        if (!watch) return undefined;
        const follower = new PageFollower({ read, schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } });
        const stop = watch(workspaceId, (signal) => {
            if ('state' in signal) setLive(signal.state);
            else follower.ring();
        });
        return () => { stop(); follower.stop(); setLive(undefined); };
    }, [host, workspaceId, read]);
    const [marking, setMarking] = useState<PublishedOp | null>(null);
    // One press marks exactly the releases that were shown (Tynn #1819). However it ends, the page is read again before the next one.
    const mark = async (shown: readonly PublishedEarlier[]) => {
        if (!host.pageAct) { setMarking({ phase: 'refused', reason: 'This Genie cannot write to Tynn here.' }); return; }
        setMarking({ phase: 'running' });
        const r = await host.pageAct(workspaceId, { action: MARK_PUBLISHED, body: markPublishedBody(shown) })
            .catch(() => ({ ok: false, state: 'error', reason: 'No answer came. Look at what is unfinished here now.' }) as const);
        await read().catch(() => {});
        if (!r.ok) setMarking({ phase: 'refused', reason: r.reason });
        else setMarking(r.page === null && r.marked ? { phase: 'done', did: r.marked } : null);
    };
    return <TynnReleasesPanel state={state} live={live} onKind={setKind} marking={marking} onMarkPublished={(shown) => { void mark(shown); }} />;
}

/**
 * The Spikes page (PM GC-3, Tynn #936): the groups and one group, read at the contract's doors. Decide goes through the
 * page's write; a person's decide is a draft memo, so the group is read again and shows it waiting for its signer on
 * tynn.ai. A refused decide stays on the page in Tynn's words until the next decide.
 */
export function TynnSpikesTab({ workspaceId, host }: { workspaceId: string; host: TynnTabHost }) {
    const [state, setState] = useState<TynnPageState<SpikesView>>({ state: 'loading' });
    const [group, setGroup] = useState<number | null>(null);
    const [decide, setDecide] = useState<SpikeDecideOp | null>(null);
    const read = useCallback(async () => {
        if (!host.page) { setState({ state: 'error', reason: 'This Genie cannot read Tynn\'s Spike page.' }); return; }
        const r = await host.page(workspaceId, 'spikes', group === null ? {} : { group: String(group) });
        if (r.ok && r.page === 'spikes') setState({ state: 'ready', view: r.view });
        else if (r.ok) setState({ state: 'error', reason: 'Tynn answered with a different workspace page.' });
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId, group]);
    useEffect(() => { void read(); }, [read]);
    const pick = (n: number) => { setDecide(null); setGroup(n); };
    const onDecide = async (body: Record<string, unknown>) => {
        const chosen = state.state === 'ready' ? state.view.chosen : null;
        if (!host.pageAct || chosen === null) return;
        setDecide({ phase: 'running' });
        const r = await host.pageAct(workspaceId, { action: 'spike_group.decide', id: String(chosen), body });
        if (r.ok) { wasSaved(body); setDecide(null); await read(); } else setDecide({ phase: 'refused', refusal: r });
    };
    return <TynnSpikesPanel state={state} onGroup={pick} onDecide={(b) => { void onDecide(b); }} decide={decide} />;
}

/** Which row a rules write belongs to, so the panel shows its progress and its refusal there. */
function rulesOpKey(input: TynnPageActionInput): string {
    if (input.action === 'rules.repo.edit') return `repository:${input.id ?? ''}`;
    if (input.action === 'rules.agent.edit') return `agent:${input.id ?? ''}`;
    if (input.action === 'rules.override.select') return 'override:new';
    if (input.action === 'rules.override.clear') return `override:${input.id ?? ''}`;
    return `proposal:${input.id ?? ''}`;
}

/**
 * The Rules page (PM GC-4, Tynn #935): the project owner's rules and the agents' pending proposals, read at the
 * contract's doors. Each write goes through the page's write; on success the rules are read again. A stale revision is
 * said plainly and the rules are read again at once, so the next edit starts from what Tynn has; any other refusal stays
 * on the page in Tynn's words until the next write.
 */
export function TynnRulesTab({ workspaceId, host }: { workspaceId: string; host: TynnTabHost }) {
    const [state, setState] = useState<TynnPageState<RulesView>>({ state: 'loading' });
    const [op, setOp] = useState<RulesOp | null>(null);
    const read = useCallback(async () => {
        if (!host.page) { setState({ state: 'error', reason: 'This Genie cannot read Tynn\'s Rules page.' }); return; }
        const r = await host.page(workspaceId, 'rules', {});
        if (r.ok && r.page === 'rules') setState({ state: 'ready', view: r.view });
        else if (r.ok) setState({ state: 'error', reason: 'Tynn answered with a different workspace page.' });
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId]);
    useEffect(() => { void read(); }, [read]);
    const onAction = async (input: TynnPageActionInput) => {
        if (!host.pageAct) return;
        const key = rulesOpKey(input);
        setOp({ key, phase: 'running' });
        const r = await host.pageAct(workspaceId, input);
        if (r.ok) { wasSaved(input); setOp(null); await read(); return; }
        setOp({ key, phase: 'refused', refusal: r });
        if (r.state !== 'mismatch' && r.code === 'stale_revision') await read();
    };
    return <TynnRulesPanel state={state} op={op} onAction={(i) => { void onAction(i); }} />;
}

/** The tab: the page nav, and the page that is open. */
export function TynnTab({ workspaceId, host: rawHost, issues: rawIssues, initialSection, updates }: { workspaceId: string; host: TynnTabHost; issues?: TynnIssuesHost | undefined; initialSection?: TynnSectionId; updates?: TynnUpdateControls | undefined }) {
    // A GENIE AND A TYNN THAT DO NOT MATCH (PM GC-1) are one notice in place of the page, whichever page found out.
    const [mismatch, setMismatch] = useState<TynnMismatchShown | null>(null);
    const [attempt, setAttempt] = useState(0);
    // A host from before beta.68 says Tynn's refusal only as a page's error; it is the host that is old (Tynn #1129).
    const [oldHostSaid, setOldHostSaid] = useState<TynnTooOld | null>(null);
    const heardOldHost = useCallback((reason: string) => { const said = tooOldSaidByOldHost(reason); if (said) setOldHostSaid(said); }, []);
    const host = useMemo(() => guardMismatch(rawHost, setMismatch, heardOldHost), [rawHost, heardOldHost]);
    const issues = useMemo(() => (rawIssues ? guardMismatch(rawIssues, setMismatch, heardOldHost) : undefined), [rawIssues, heardOldHost]);
    // A page this host cannot read is not offered; the board always is. Issues has its own door (row I1).
    const offered = TYNN_SECTIONS.map((s) => s.id).filter((id) => id === 'board' || (id === 'issues' ? issues !== undefined : host.page !== undefined));
    // A link that names a page wins; else the page you were on (Tynn #545); else Home, as tynn.ai's project opens, or the
    // board in a window with no page door.
    const [section, setSection] = useState<TynnSectionId>(() => initialSection ?? readTynnSection(deviceStore(), workspaceId, offered) ?? (host.page ? TYNN_FIRST_SECTION : 'board'));
    const choose = (id: TynnSectionId) => { setSection(id); writeTynnSection(deviceStore(), workspaceId, id); };
    // Genie too old for Tynn (Tynn #1106): one notice in place of every page, and no page asks Tynn for anything.
    // Genie's own update controls: the ones this tab was handed (PM GC-1), else the ones Shell provides (Tynn #1106).
    const { tooOld: hostSays, updates: shellUpdates, hostOlder } = useContext(TynnTooOldContext);
    const tooOld = hostSays ?? (hostOlder ? oldHostSaid : null);
    const updateControls = updates ?? shellUpdates ?? undefined;
    if (tooOld) {
        return (
            <div data-tynn-tab="" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
                <TynnTooOldNotice tooOld={tooOld} updates={updateControls ?? null} />
            </div>
        );
    }
    return (
        <div data-tynn-tab="" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {offered.length > 1 ? <TynnSectionNav current={section} onSection={choose} offered={offered} /> : null}
            <div className="flex min-h-0 min-w-0 flex-1 overflow-auto">
                {mismatch ? <TynnMismatchNotice shown={mismatch} updates={updateControls} onRecheck={() => { setMismatch(null); setAttempt((n) => n + 1); }} />
                    : <FormsOfWorkspace.Provider value={workspaceId}><TynnSectionPage key={`${section} ${attempt}`} section={section} workspaceId={workspaceId} host={host} issues={issues} /></FormsOfWorkspace.Provider>}
            </div>
        </div>
    );
}

function TynnSectionPage({ section, workspaceId, host, issues }: { section: TynnSectionId; workspaceId: string; host: TynnTabHost; issues: TynnIssuesHost | undefined }) {
    return section === 'issues' && issues ? <TynnIssuesTab workspaceId={workspaceId} host={issues} />
        : section === 'spikes' && host.page ? <TynnSpikesTab workspaceId={workspaceId} host={host} />
        : section === 'rules' && host.page ? <TynnRulesTab workspaceId={workspaceId} host={host} />
        : section === 'releases' && host.page ? <TynnReleasesTab workspaceId={workspaceId} host={host} />
        : section === 'home' && host.page ? <TynnHomeTab workspaceId={workspaceId} host={host} />
        : section === 'features' && host.page ? <TynnFeaturesTab workspaceId={workspaceId} host={host} />
            : <TynnBoardTab workspaceId={workspaceId} host={host} />;
}
