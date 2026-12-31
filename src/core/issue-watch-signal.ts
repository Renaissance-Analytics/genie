import { isAlertUrl, SECURITY_DECK_PREFIX, securityAbout, type SecurityAbout, type SecurityAlert } from './security-notices.js';
/**
 * THE SOUND OF AN ISSUEWATCH BATCH, AS GENIE-HOST SAYS IT TO ITS WINDOWS (Tynn #934 task #1474). genie-host hears Tynn and
 * holds IssueWatch; a batch plays one sound per kind (core/issue-watch.ts `issueWatchSoundKinds`) in the windows open NOW.
 * It travels as a tool signal, the road mail's and the things' sounds take, and it is never kept for a later window. The
 * signal names one of the four sound rows and nothing else: what a window is handed is read strictly, so no other
 * `genie:action` kind can be said this way.
 */
export const ISSUE_WATCH_SOUNDS = ['ghissue', 'ghpr', 'ghsecurity', 'ghci'] as const;
export type IssueWatchSoundKind = (typeof ISSUE_WATCH_SOUNDS)[number];

export interface IssueWatchSoundSignal {
    readonly kind: 'issuewatch';
    readonly sound: IssueWatchSoundKind;
    /** The security alerts a `ghsecurity` sound is for (Tynn #1118): what its chip shows and opens. Absent = none said. */
    readonly alerts?: readonly SecurityAbout[];
    /** The workspace here it is about (Tynn #1693): its row in Activity. Absent = none here. */
    readonly workspaceId?: string;
}

export function issueWatchSoundSignal(sound: IssueWatchSoundKind, alerts: readonly SecurityAlert[] = [], workspaceId?: string): IssueWatchSoundSignal {
    return { kind: 'issuewatch', sound, ...(sound === 'ghsecurity' && alerts.length > 0 ? { alerts: alerts.map(securityAbout) } : {}), ...(workspaceId === undefined ? {} : { workspaceId }) };
}

/** The sound a tool signal names; anything that does not read is no sound. */
export function readIssueWatchSound(raw: unknown): IssueWatchSoundKind | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const signal = raw as { kind?: unknown; sound?: unknown };
    if (signal.kind !== 'issuewatch' || typeof signal.sound !== 'string') return null;
    return ISSUE_WATCH_SOUNDS.find((s) => s === signal.sound) ?? null;
}

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);

/** One alert as a window was handed it: every field read strictly, and a link that is not GitHub's https page drops it. */
function readAbout(raw: unknown): SecurityAbout | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const ref = text(r.ref, 200);
    const title = text(r.title, 500);
    const deckId = text(r.deckId, 300);
    if (ref === null || title === null || deckId === null || !deckId.startsWith(SECURITY_DECK_PREFIX) || !isAlertUrl(r.url)) return null;
    return { ref, title, repo: text(r.repo, 200), severity: text(r.severity, 40), url: r.url, deckId };
}

/** THE SOUND, THE ALERTS IT IS FOR (Tynn #1118) AND ITS WORKSPACE, read strictly: no sound, no signal; an alert that does not read is dropped. */
export function readIssueWatchSignal(raw: unknown): { sound: IssueWatchSoundKind; alerts: SecurityAbout[]; workspaceId: string | null } | null {
    const sound = readIssueWatchSound(raw);
    if (sound === null) return null;
    const list = (raw as { alerts?: unknown }).alerts;
    const alerts = sound === 'ghsecurity' && Array.isArray(list) ? list.slice(0, 20).map(readAbout).filter((a): a is SecurityAbout => a !== null) : [];
    return { sound, alerts, workspaceId: text((raw as { workspaceId?: unknown }).workspaceId, 200) };
}
