import type { AlertKind } from './alerts.js';
import { isTynnAnswerAgain, TYNN_APPROVAL_DECK_PREFIX, TYNN_NOTICE_DECK_PREFIX } from './tynn-approvals.js';
import { COUNCIL_DECK_PREFIX, firstCouncilDeckId, isCouncilAnswerAgain } from './council-deck.js';
import { noticeClass, waitsOnPerson, type DeckItem } from './deck.js';
import { SECURITY_GROUP_DECK_ID } from './security-notices.js';

/**
 * WHICH ALERTS JUST HAPPENED (§6.3) — derived from two consecutive snapshots, never from a timer. A
 * Deck item that was not there before is an alert by its origin prefix (`q_` question, `appr_` /
 * `approval:` approval, `msg_` mail); an agent row that TURNED broken is a broken alert. A finish is
 * `finishAlerts` below: a handoff is for agents and is no Deck item (Tynn #658), so the person hears an
 * agent finish and has nothing left to read or clear. What persists alerts nobody twice; the first
 * snapshot after boot alerts nobody at all.
 */

export interface Alert {
    readonly kind: AlertKind;
    readonly workspace: string;
    readonly agent: string;
    readonly detail: string;
    /** The agent it was, when it was one (Tynn #1057: its cue is seen when that agent is opened). */
    readonly agentId?: string | null;
    /** The Deck item it is (Tynn #1134): its Activity row knows whether it still waits. */
    readonly deckId?: string | undefined;
    /** An agent that waits for the person, and is not broken (Tynn #1804): the notice says so. */
    readonly needsYou?: true | undefined;
}

export interface AlertSnapshot {
    readonly deckItems: readonly DeckItem[] | null;
    readonly agents: readonly AlertAgent[];
}

export interface AlertAgent {
    id: string; name: string; workspaceId: string; state: string; reason: string | null;
    /** Why it broke is known a moment later (Tynn #1226): it is told then, with that. */
    reasonComing?: true | undefined;
    handoff?: { text: string; at: number } | null | undefined;
    /** Its provider stopped it (Tynn #1804). */
    afterStop?: 'goes-on' | 'waits' | undefined;
}

/** What the alerts read of each row: for the toast of every window and for genie-host's Activity alike. */
export const alertAgents = (rows: readonly AlertAgent[]): AlertAgent[] => rows.map((a) => ({
    id: a.id, name: a.name, workspaceId: a.workspaceId, state: a.state, reason: a.reason, ...(a.reasonComing ? { reasonComing: true as const } : {}), handoff: a.handoff ?? null, ...(a.afterStop ? { afterStop: a.afterStop } : {}),
}));
/** Broken, and with its reason: one alert, at the first snapshot that has both. */
const isTold = (a: AlertAgent): boolean => a.state === 'broken' && a.reasonComing !== true;

function kindOf(item: DeckItem): AlertKind | null {
    if (isTynnAnswerAgain(item.id) || isCouncilAnswerAgain(item.id)) return null;
    if (item.id.startsWith('q_')) return 'question';
    // It needs the person and asks for no approval; its card is there to say it, so it is only heard (Tynn #1210).
    if (item.id.startsWith(TYNN_NOTICE_DECK_PREFIX)) return 'genieneeds';
    if (item.id.startsWith('appr_') || item.id.startsWith('approval:') || item.id.startsWith(TYNN_APPROVAL_DECK_PREFIX) || item.id.startsWith(COUNCIL_DECK_PREFIX)) return 'approval';
    if (item.id.startsWith('msg_')) return 'mail';
    // A notice of Genie's own that waits on the person sounds as one (Tynn #1068); one that only tells adds no alert here.
    if (item.source === 'genie' && noticeClass(item) === 'action') return 'genieneeds';
    return null;
}

/**
 * WHAT STARTS ASKING UNDER THE NOTICE SEVERAL ALERTS SHARE (Tynn #1195): that notice only gets longer, so each alert is looked
 * at. One is heard by its own name; several at the same moment are heard once, as the notice. A list that only changes is not.
 */
function startsAsking(before: ReadonlyMap<string, DeckItem>, now: readonly DeckItem[]): DeckItem | null {
    const fresh = now.filter((i) => { const was = before.get(i.id); return i.listed === 'grouped' && !(was && waitsOnPerson(was)); });
    return fresh.length > 1 ? now.find((i) => i.id === SECURITY_GROUP_DECK_ID) ?? fresh[0]! : fresh[0] ?? null;
}

export function alertsBetween(prev: AlertSnapshot | null, next: AlertSnapshot): Alert[] {
    if (prev === null) return [];
    const alerts: Alert[] = [];
    const seen = new Map((prev.deckItems ?? []).map((i) => [i.id, i]));
    // A request that says something else now is the same request: the person changed it, or its council did (Tynn #1288).
    const asked = new Set([...seen.keys()].filter((id) => id.startsWith(COUNCIL_DECK_PREFIX)).map(firstCouncilDeckId));
    const shared = startsAsking(seen, next.deckItems ?? []);
    for (const item of next.deckItems ?? []) {
        const was = seen.get(item.id);
        // Listed quietly until now and asking from now on is an arrival (Tynn #1195); left on its own by a group is not.
        const arrived = item.id === SECURITY_GROUP_DECK_ID || item.listed === 'grouped' ? item === shared : !was || (was.listed === 'quiet' && item.listed === undefined);
        if (!arrived || (item.id.startsWith(COUNCIL_DECK_PREFIX) && asked.has(firstCouncilDeckId(item.id)))) continue;
        const kind = item === shared ? 'genieneeds' : kindOf(item);
        if (!kind) continue;
        // Genie's own ask with no agent behind it is said as Genie's (its workspace is Genie's own, `__genie__`), never "—@—".
        const genies = kind === 'genieneeds' && item.source === 'genie' && item.agentId === null;
        alerts.push({ kind, workspace: genies ? '__genie__' : item.workspaceId ?? '—', agent: genies ? 'Genie' : item.agentName ?? item.agentId ?? '—', agentId: item.agentId, detail: item.title, deckId: item.id });
    }
    const wasBroken = new Set(prev.agents.filter(isTold).map((a) => a.id));
    for (const a of next.agents) {
        if (isTold(a) && !wasBroken.has(a.id)) alerts.push({ kind: 'broken', workspace: a.workspaceId, agent: a.name, agentId: a.id, detail: a.reason ?? 'broken', ...(a.afterStop === 'waits' ? { needsYou: true as const } : {}) });
    }
    return alerts;
}

/**
 * AN AGENT FINISHED (Tynn #658): its row's handoff is newer than the LAST one seen for it. `seen` is the caller's own
 * high-water mark per agent (App.tsx keeps it in a ref), never the previous row: a row can lose its handoff and get the
 * same one back (the replica rehydrating, a remote reconnecting), and read from the previous row that was a second
 * alert for one finish. An agent not seen before is recorded and alerts nobody — the first look after boot, or an agent
 * newly listed with an old handoff.
 */
export function finishAlerts(seen: ReadonlyMap<string, number | null>, agents: AlertSnapshot['agents']): { alerts: Alert[]; seen: ReadonlyMap<string, number | null> } {
    const next = new Map(seen);
    const alerts: Alert[] = [];
    for (const a of agents) {
        const at = a.handoff?.at ?? null;
        if (!next.has(a.id)) {
            next.set(a.id, at);
            continue;
        }
        const last = next.get(a.id) ?? null;
        if (at === null || (last !== null && at <= last)) continue;
        next.set(a.id, at);
        alerts.push({ kind: 'finished', workspace: a.workspaceId, agent: a.name, agentId: a.id, detail: `${a.name} finished: ${a.handoff!.text}` });
    }
    return { alerts, seen: next };
}
