import type { DeckItem, DeckLine } from './deck.js';

/**
 * WHAT AN AGENT ASKED TYNN FOR, ON THE DECK (Tynn #1184; the owner, 2026-12-22: "approval should occur in Genie, not in
 * Tynn"). Pure: a waiting request as Tynn lists it (`GET /api/v1/me/approvals`), and the Deck item that says it in the
 * words Tynn's own page shows. Asking Tynn, deciding and starting the agent are main/tynn-approvals.ts.
 */

/** Its own prefix: the approval queue (`appr_`) holds none of these, so nothing that resolves that queue can answer one. */
export const TYNN_APPROVAL_DECK_PREFIX = 'tynnreq_';
/** The same request after an answer Tynn did not take: the person just pressed it, so it is not news again (alert-diff.ts). */
export const isTynnAnswerAgain = (id: string): boolean => /^tynnreq_[^_]+_\d+$/.test(id);
/** The Deck id a request had before any answer Tynn did not take: it is the same request, still waiting. */
export const firstTynnDeckId = (id: string): string => (isTynnAnswerAgain(id) ? id.slice(0, id.lastIndexOf('_')) : id);
/** What is left after a decision: a notice of Genie's that asks for no approval, though it is under the same prefix (Tynn #1210). */
export const TYNN_NOTICE_DECK_PREFIX = `${TYNN_APPROVAL_DECK_PREFIX}left_`;
export const TYNN_APPROVE = 'approve';
export const TYNN_DECLINE = 'decline';
/** On what is left after a decision (the agent did not start): try again, or put it away. */
export const TYNN_RETRY = 'retry';
export const TYNN_DISMISS = 'dismiss';

export interface TynnApproval {
    readonly id: string;
    readonly projectId: string;
    /** What the person's answer is an answer to; Tynn refuses one that names another. */
    readonly digest: string;
    readonly at: number;
    /** The new agent's name and its role, as Tynn labels it. */
    readonly name: string;
    readonly role: string;
    /** The agent that asked, by name; null when Tynn no longer knows it. */
    readonly by: string | null;
    readonly lines: readonly DeckLine[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): string => (Array.isArray(v) ? v.map(text).filter((s) => s !== '').join(', ') : '');

/**
 * AN APPROVE THE PERSON PRESSED, kept on disk from before it is sent until its agent runs (Tynn #1196). It is what Tynn needs
 * to be asked again, and nothing secret: no key (Tynn's answer has none; the agent's first start mints it into the keychain),
 * no sign-in, none of the agent's instructions. `person`: the Tynn user who pressed it, since only they may ask again.
 */
export interface KeptApprove {
    readonly id: string;
    readonly digest: string;
    readonly projectId: string;
    readonly name: string;
    readonly person: string;
    readonly at: number;
    /** Tynn said it is approved, and its agent did not start: seen running, it is over, whoever started it (Tynn #1203). */
    readonly approved?: true;
}

/** The kept file, read: a row with a piece missing is not one, and nothing else in a row is carried on. */
export function readKeptApproves(raw: unknown): KeptApprove[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((row: Record<string, unknown> | null): KeptApprove[] => {
        const [id, digest, projectId, name, person] = [text(row?.id), text(row?.digest), text(row?.projectId), text(row?.name), text(row?.person)];
        const at = row?.at;
        return [id, digest, projectId, name, person].includes('') || typeof at !== 'number' ? [] : [{ id, digest, projectId, name, person, at, ...(row?.approved === true ? { approved: true as const } : {}) }];
    });
}

/** Tynn answers its list with the oldest so many, and no word that there are more. */
export const TYNN_LIST_LIMIT = 50;

/**
 * What the list says of the requests that are NOT shown from it. `listed`: every id in it, also of a row Genie cannot read: that
 * one still waits. `whole`: it is a list, and shorter than the most Tynn gives, so a request it lacks waits no more. A full
 * one may only have left it out (Tynn #1203).
 */
export function tynnListReach(body: unknown): { listed: ReadonlySet<string>; whole: boolean } {
    const rows = (body as { approvals?: unknown } | null)?.approvals;
    if (!Array.isArray(rows)) return { listed: new Set(), whole: false };
    return { listed: new Set(rows.map((row: Record<string, unknown> | null) => text(row?.id)).filter((id) => id !== '')), whole: rows.length < TYNN_LIST_LIMIT };
}

/** Tynn's list, read: requests for a new agent only. A row of another kind, or one with a piece missing, is not shown. */
export function readTynnApprovals(body: unknown): TynnApproval[] {
    const rows = (body as { approvals?: unknown } | null)?.approvals;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: Record<string, unknown> | null): TynnApproval[] => {
        const r = row?.agent_request as Record<string, unknown> | null | undefined;
        const [id, projectId, digest, name, role] = [text(row?.id), text(row?.project_id), text(row?.digest), text(r?.name), text(r?.role)];
        if (row?.kind !== 'agent' || [id, projectId, digest, name, role].includes('')) return [];
        const by = text(r?.agent) || null;
        const at = Date.parse(text(row.requested_at));
        const lines: DeckLine[] = [
            { text: text(r?.description) },
            { label: 'May', text: list(r?.can) },
            { label: 'May not', text: list(r?.cannot) },
            { text: text(r?.note) },
            { label: `${by ?? 'The agent'} says`, text: text(r?.reason) },
        ];
        return [{ id, projectId, digest, name, role, by, at: Number.isNaN(at) ? 0 : at, lines: lines.filter((l) => l.text !== '') }];
    });
}

/** `exists`: an agent of the name it asks for is already in that workspace. */
export interface TynnApprovalPlace { readonly workspaceId: string; readonly agentId: string | null; readonly exists: boolean }

/** What Approve does, before it is pressed: with an agent of that name here, that one runs, not the one described (Tynn #1196). */
const outcome = (name: string, exists: boolean): DeckLine => ({ text: exists
    ? `An agent named ${name} is already here. Approving uses that one, with the instructions it has now. No new agent is made.`
    : 'Approving creates it, and Genie starts it with its own key; there is nothing to copy.' });

/** `why`: why an earlier answer did not reach Tynn. `n`: counts those, so the toast's buttons are live again. */
export function tynnApprovalItem(a: TynnApproval, place: TynnApprovalPlace, why: string | null, n: number): DeckItem {
    return {
        id: `${TYNN_APPROVAL_DECK_PREFIX}${a.id}${n > 0 ? `_${n}` : ''}`,
        source: 'agent-question',
        agentId: place.agentId,
        agentName: a.by ?? 'Tynn',
        workspaceId: place.workspaceId,
        title: `${a.by ?? 'An agent'} asks for a new agent: ${a.name} (${a.role})`,
        lines: place.exists ? [outcome(a.name, true), ...a.lines] : [...a.lines, outcome(a.name, false)],
        blocking: true,
        priority: 'high',
        at: a.at,
        answer: { kind: 'inline', options: [{ id: TYNN_APPROVE, label: 'Approve', tone: 'ok' }, { id: TYNN_DECLINE, label: 'Decline', tone: 'bad' }] },
        forwardedFrom: null,
        ...(why ? { why } : {}),
    };
}
