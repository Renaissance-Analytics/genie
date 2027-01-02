import type { BoardCard, BoardDetail, BoardRefusal, BoardView } from './tynn-board.js';
import type { TynnIssuesHost } from './tynn-issues.js';
import type { TynnPageView, TynnTabHost } from './tynn-pages.js';

/**
 * THE TYNN TAB OF A WINDOW THAT MAY ONLY LOOK (Tynn #1832). Tynn says what the person may do; this computer's answer comes
 * on top of it: everything Tynn sends is read, and every "may" in it is no. So the panels have one way to draw a person who
 * may only read, whoever says so. An action that was still on the screen is refused in the same words, and is not sent.
 */
const noVerbs = (c: BoardCard): BoardCard => (c.verbs.length === 0 ? c : { ...c, verbs: [] });

const boardOf = (v: BoardView): BoardView => ({
    ...v,
    readOnly: true,
    next: null,
    columns: v.columns.map((c) => ({ ...c, cards: c.cards.map(noVerbs) })),
    proposed: { ...v.proposed, cards: v.proposed.cards.map(noVerbs) },
    claims: v.claims === null ? null : { ...v.claims, canAssign: false },
});

const detailOf = (d: BoardDetail): BoardDetail => ({ ...d, readOnly: true });
/** An answer that may carry a Slice: absent and null stay what they were. */
const withDetail = <R extends { readonly detail?: BoardDetail | null }>(r: R): R => (r.detail ? { ...r, detail: detailOf(r.detail) } : r);

function pageOf<P extends TynnPageView>(p: P): P {
    const at = p as TynnPageView;
    const read = (): TynnPageView => {
        switch (at.page) {
            case 'home': return at.view.details === null ? at : { ...at, view: { ...at.view, details: { ...at.view.details, canEdit: false } } };
            case 'features': return { ...at, view: { ...at.view, canManage: false } };
            case 'issues': return { ...at, view: { ...at.view, canTriage: false } };
            case 'rules': return at.view.access !== 'owner' ? at
                : { ...at, view: { ...at.view, canManage: false, proposals: at.view.proposals.map((x) => ({ ...x, canDecide: false })) } };
            // Nothing in these two says what the person may do.
            case 'releases': case 'spikes': return at;
        }
    };
    return read() as P;
}

/** The tab's board and pages, to read only. What the host cannot do stays absent. */
export function lookOnlyTynn(host: TynnTabHost, why: string): TynnTabHost {
    const no = async (): Promise<BoardRefusal> => ({ ok: false, state: 'error', reason: why });
    const { page, changes } = host;
    return {
        ...host,
        read: async (ws, scope) => { const r = await host.read(ws, scope); return r.ok ? withDetail({ ...r, view: boardOf(r.view) }) : r; },
        act: no,
        ...(changes ? { changes: async (...at: Parameters<typeof changes>) => { const r = await changes(...at); return r.ok ? withDetail(r) : r; } } : {}),
        ...(page ? { page: async (...at: Parameters<typeof page>) => { const r = await page(...at); return r.ok ? pageOf(r) : r; } } : {}),
        ...(host.pageAct ? { pageAct: no } : {}),
    };
}

/** Its issues, to read only. */
export function lookOnlyIssues(host: TynnIssuesHost, why: string): TynnIssuesHost {
    return {
        ...host,
        read: async (ws, filters) => { const r = await host.read(ws, filters); return r.ok ? { ...r, view: { ...r.view, canTriage: false } } : r; },
        act: async () => ({ ok: false, state: 'error', reason: why }),
    };
}
