import { Button, Icon } from '@particle-academy/react-fancy';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cardOf, performBoardAction, performClaimThenStart, type BoardActionInput, type BoardDetail, type BoardOp, type BoardView, type Claimant, type LiveState, type ReleaseOption, type TynnBoardHost } from '../../core/tynn-board.js';
import { PageFollower } from '../../core/tynn-pages.js';
import { wasSaved, whenDeleted } from '../kept-forms.js';
import { SliceHead, TynnSlicePanel } from './TynnSlicePanel.js';

type Read = { readonly state: 'loading' } | { readonly state: 'unread'; readonly reason: string } | { readonly state: 'ready'; readonly view: BoardView; readonly detail: BoardDetail };

/**
 * One Slice opened from a page that is not the board (Tynn #1828), by its id. It is read through the board's own door (the board
 * with the Slice as its focus), which says with it who may do what here and who holds it, and is asked again at every ring.
 */
export function TynnSliceTab({ workspaceId, host, id, name, backTo, onBack }: { workspaceId: string; host: TynnBoardHost; id: string; name: string; backTo: string; onBack: () => void }) {
    const [state, setState] = useState<Read>({ state: 'loading' });
    const [op, setOp] = useState<BoardOp | null>(null);
    const [live, setLive] = useState<LiveState | undefined>(undefined);
    const [releases, setReleases] = useState<readonly ReleaseOption[] | 'loading' | null>('loading');
    const [claimants, setClaimants] = useState<readonly Claimant[] | 'loading' | null>(null);
    const [asking, setAsking] = useState(false);
    const asked = useRef(0);
    const read = useCallback(async () => {
        const mine = asked.current += 1;
        const r = await host.read(workspaceId, { focus: `slice:${id}` });
        // A later read is on its way or here: this one is older.
        if (mine !== asked.current) return;
        if (r.ok && r.detail) { setState({ state: 'ready', view: r.view, detail: r.detail }); return; }
        const reason = r.ok ? r.detailRefused ?? 'Tynn did not show this Slice.' : r.reason;
        // What is on screen stays while Tynn cannot be reached; a Slice Tynn no longer shows, or a sign-in that ended, does not.
        setState((now) => (now.state === 'ready' && !r.ok && r.state === 'error' ? now : { state: 'unread', reason }));
    }, [host, workspaceId, id]);
    const readReleases = useCallback(async () => {
        const r = await host.act(workspaceId, { action: 'releases.list', ids: {} });
        setReleases((was) => (r.ok ? r.releases ?? [] : Array.isArray(was) ? was : []));
    }, [host, workspaceId]);
    useEffect(() => { void read(); void readReleases(); return () => { asked.current += 1; }; }, [read, readReleases]);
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
    const act = async (input: BoardActionInput) => {
        const gone = input.action === 'slice.delete' ? whenDeleted({ record: id }) : null;
        const r = input.action === 'slice.claim-start'
            ? await performClaimThenStart(host, workspaceId, 'slice', input.ids, setOp)
            : await performBoardAction(host, workspaceId, input, setOp);
        if (r.ok) { wasSaved(input); gone?.(); }
        if (r.ok && input.action === 'slice.delete') { onBack(); return; }
        await read();
    };
    const again = async () => { setAsking(true); try { await read(); } finally { setAsking(false); } };
    // Read (again), what had the focus here may be gone, or rested meanwhile and lost it: Try again has it again, else this page.
    const page = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (asking || document.activeElement !== document.body) return;
        (page.current?.querySelector<HTMLElement>('[data-tynn-slice-again]') ?? page.current)?.focus({ preventScroll: true });
    }, [state.state, asking]);
    const here = (content: ReactNode) => <div ref={page} data-tynn-place-top="" data-tynn-slice-page={state.state} tabIndex={-1} className="absolute inset-0 outline-none">{content}</div>;
    if (state.state !== 'ready') {
        return here(
            <article aria-label={name} className="absolute inset-0 flex flex-col bg-[var(--bg-1)]">
                <SliceHead backTo={backTo} onBack={onBack}><span className="text-[12px] text-[var(--fg-2)]">{name}</span></SliceHead>
                {state.state === 'loading'
                    ? <p className="flex items-center gap-1.5 p-4 text-[12px] text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" /> Reading Tynn…</p>
                    : (
                        <div className="flex flex-wrap items-center gap-2 p-4 text-[12px]">
                            <p role="alert" data-tynn-detail-refused="" className="text-[var(--warning)]">{state.reason}</p>
                            <Button type="button" size="sm" icon="refresh-cw" loading={asking} data-tynn-slice-again="" onClick={() => { void again(); }}>Try again</Button>
                        </div>
                    )}
            </article>,
        );
    }
    return here(
        <TynnSlicePanel key={id} detail={state.detail} op={op} readOnly={state.view.readOnly} backTo={backTo} onClose={onBack} onAction={(input) => { void act(input); }} live={live}
            releases={releases} onLoadReleases={() => { void readReleases(); }} card={cardOf(state.view, id)} claims={state.view.claims}
            claimants={claimants} onLoadClaimants={() => {
                setClaimants('loading');
                void host.act(workspaceId, { action: 'board.claimants', ids: {} }).then((r) => setClaimants(r.ok ? r.claimants ?? [] : []), () => setClaimants([]));
            }} />,
    );
}
