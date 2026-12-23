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

/** An Approve not known to be finished (Tynn #1196). Shape only: nothing is kept yet. */
export interface KeptApprove {
    readonly id: string;
    readonly digest: string;
    readonly projectId: string;
    readonly name: string;
    readonly person: string;
    readonly at: number;
}

export function readKeptApproves(_raw: unknown): KeptApprove[] {
    return [];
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
        return [{ id, projectId, digest, name, role, by, at: Number.isNaN(at) ? 0 : at, lines: [...lines.filter((l) => l.text !== ''), { text: 'Approving creates it, and Genie starts it with its own key; there is nothing to copy.' }] }];
    });
}

export interface TynnApprovalPlace { readonly workspaceId: string; readonly agentId: string | null }

/** `why`: why an earlier answer did not reach Tynn. `n`: counts those, so the toast's buttons are live again. */
export function tynnApprovalItem(a: TynnApproval, place: TynnApprovalPlace, why: string | null, n: number): DeckItem {
    return {
        id: `${TYNN_APPROVAL_DECK_PREFIX}${a.id}${n > 0 ? `_${n}` : ''}`,
        source: 'agent-question',
        agentId: place.agentId,
        agentName: a.by ?? 'Tynn',
        workspaceId: place.workspaceId,
        title: `${a.by ?? 'An agent'} asks for a new agent: ${a.name} (${a.role})`,
        lines: a.lines,
        blocking: true,
        priority: 'high',
        at: a.at,
        answer: { kind: 'inline', options: [{ id: TYNN_APPROVE, label: 'Approve', tone: 'ok' }, { id: TYNN_DECLINE, label: 'Decline', tone: 'bad' }] },
        forwardedFrom: null,
        ...(why ? { why } : {}),
    };
}
