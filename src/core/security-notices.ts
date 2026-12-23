import type { DeckItem } from './deck.js';
import type { IwItem } from './issue-watch.js';

/**
 * A SECURITY ALERT IS SOMETHING TO ACT ON, NEVER A CHIP THAT VANISHES (Tynn #1118; the owner, 2026-12-16: clicking the red
 * shield on the Dashboard cleared it and showed nothing — he had no idea what the alert was or how to act).
 *
 * Each NEW security alert IssueWatch hears (Dependabot, code scanning, secret scanning: `security.new`) is a notice of
 * Genie's own, ACTION NEEDED (Tynn #1068: a persistent toast with its own buttons — Open on GitHub, Dismiss — counted in
 * Needs you and the rail badge) UNTIL GITHUB SAYS IT IS CLOSED (fixed or dismissed there), read back from GitHub itself.
 *
 * An agent's word is not enough (2026-12-16: a real alert is the owner's top priority, and an agent marking one "handled"
 * must never hide it). An agent that dealt with it says so (`checkIssues` action `handled`): Genie re-reads the alert from
 * GitHub at once, and while GitHub still has it open the notice keeps asking, with the agent's word beside it — "tynn says:
 * test-only false positive (still open on GitHub)". Closed on GitHub, it turns INFO: "Closed on GitHub (dismissed) · tynn:
 * test-only false positive". GitHub that cannot be read (signed out, no permission) closes nothing.
 *
 * Kept by genie-host while it runs (IssueWatch says an alert once, as it arrives). No React, no Electron.
 */
export const SECURITY_DECK_PREFIX = 'genie:security:';
export const SECURITY_OPEN_OPTION = 'open';
export const SECURITY_DISMISS_OPTION = 'dismiss';

/** The one notice several asking alerts share. Not an alert's id: those are `owner/repo:kind:n`. */
export const SECURITY_GROUP_DECK_ID = `${SECURITY_DECK_PREFIX}asking`;

/** Still open on GitHub this long after it arrived, whoever has it: the person is asked. */
export const SECURITY_OVERDUE_MS = 24 * 3_600_000;
/** An agent it waits for may be mid-turn, paused by a limit or not started yet: this long, then nobody has it. */
export const SECURITY_HAND_WAIT_MS = 3_600_000;
/** Another workspace watching the same repo hears it on its own push: this long before "no agent" is said. */
export const SECURITY_NOBODY_MS = 60_000;
/** A closed alert leaves the list this long after it arrived: its Activity row is gone by then too. */
const SECURITY_CLOSED_KEEP_MS = 7 * 86_400_000;

/** The outcome an agent names when only the person can deal with an alert (`checkIssues` handled). */
export const NEEDS_PERSON = 'needs-person';

/** An agent and an alert: `queued` for it, being given to it now (`giving`), or told in a turn that ended well (`has`). */
export type HandStage = 'queued' | 'giving' | 'has';
export interface AlertHand { readonly id: string; readonly name: string; readonly stage: HandStage; readonly at: number }
/** What the delivery says of some alerts and one agent; `dropped` = it will not get them. */
export interface HandEvent { readonly keys: readonly string[]; readonly agent: { readonly id: string; readonly name: string }; readonly stage: HandStage | 'dropped' }

/** What an agent did about an alert: who, the verb ("dismissed", "fixed"), and its words. */
export interface HandledMark { readonly by: string; readonly verb: string; readonly note: string; readonly at?: number }

export type SecurityKind = 'dependabot' | 'code-scanning' | 'secret-scanning';
const SECURITY_KINDS: readonly SecurityKind[] = ['dependabot', 'code-scanning', 'secret-scanning'];

/** GitHub's own record of an alert: open, or closed (fixed, dismissed, resolved) and how. */
export type GithubAlertState = { readonly state: 'open' | 'closed'; readonly reason: string | null };

export interface SecurityAlert {
    readonly key: string;
    readonly kind: SecurityKind;
    /** The alert's number on GitHub (its path); `null` = none said, and it cannot be re-read. */
    readonly number: number | null;
    /** `owner/repo#n`: the ref `checkIssues` lists, and the one an agent names when it says it handled it. */
    readonly ref: string;
    readonly title: string;
    readonly repo: string | null;
    readonly severity: string | null;
    readonly url: string;
    readonly at: number;
    /** What an agent said it did (`checkIssues` handled). Never closes the alert by itself. */
    readonly handled: HandledMark | null;
    /** What GitHub said when last read; `null` = not read yet (it asks, as an open one does). */
    readonly github: GithubAlertState | null;
    /** The agents it was handed to, by the delivery's word. Absent = none. */
    readonly hands?: readonly AlertHand[];
}

/** What a chip carries of an alert (core/sound-cues.ts `CueAbout`): enough to say it and open it, and its notice's id. */
export interface SecurityAbout {
    readonly ref: string;
    readonly title: string;
    readonly repo: string | null;
    readonly severity: string | null;
    readonly url: string;
    readonly deckId: string;
}

export function securityRef(item: Pick<IwItem, 'repo' | 'number'>): string {
    return item.repo ? `${item.repo}#${item.number ?? '?'}` : `#${item.number ?? '?'}`;
}

const kindOf = (kind: unknown): SecurityKind | null => SECURITY_KINDS.find((k) => k === kind) ?? null;

export function securityAlertOf(item: IwItem, at: number): SecurityAlert {
    return { key: item.key, kind: kindOf(item.kind) ?? 'code-scanning', number: item.number, ref: securityRef(item), title: item.title, repo: item.repo, severity: item.severity, url: item.url, at, handled: null, github: null };
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The alert's own record on GitHub's API, per kind; `null` when its repo or number cannot name one. */
export function githubAlertPath(alert: Pick<SecurityAlert, 'kind' | 'repo' | 'number'>): string | null {
    if (!alert.repo || !REPO.test(alert.repo) || alert.repo.split('/').some((part) => part === '.' || part === '..')) return null;
    if (alert.number === null || !Number.isInteger(alert.number) || alert.number <= 0) return null;
    return `/repos/${alert.repo}/${alert.kind}/alerts/${alert.number}`;
}

/** GitHub's answer, read strictly: its `state` (and why it closed); anything that does not read is `null` — nothing changes. */
export function readGithubAlertState(_kind: SecurityKind | string, body: unknown): GithubAlertState | null {
    if (body === null || typeof body !== 'object') return null;
    const r = body as Record<string, unknown>;
    const why = (v: unknown): string => (typeof v === 'string' && v.length > 0 ? `: ${v.replace(/_/g, ' ').slice(0, 80)}` : '');
    switch (r.state) {
        case 'open': return { state: 'open', reason: null };
        case 'fixed': return { state: 'closed', reason: 'fixed' };
        case 'closed': return { state: 'closed', reason: 'closed' };
        case 'dismissed': return { state: 'closed', reason: `dismissed${why(r.dismissed_reason)}` };
        case 'auto_dismissed': return { state: 'closed', reason: 'auto-dismissed' };
        case 'resolved': return { state: 'closed', reason: `resolved${why(r.resolution)}` };
        default: return null;
    }
}

export function securityDeckId(alert: Pick<SecurityAlert, 'key'>): string {
    return `${SECURITY_DECK_PREFIX}${alert.key}`;
}

export function securityAbout(alert: SecurityAlert): SecurityAbout {
    return { ref: alert.ref, title: alert.title, repo: alert.repo, severity: alert.severity, url: alert.url, deckId: securityDeckId(alert) };
}

/** "tynn dismissed: test-only false positive"; with no words, "atlas fixed it". */
export function handledLine(mark: Pick<HandledMark, 'by' | 'verb' | 'note'>): string {
    const note = mark.note.trim();
    return note === '' ? `${mark.by} ${mark.verb} it` : `${mark.by} ${mark.verb}: ${note}`;
}

/** Only GitHub's own https pages are links a notice or a chip opens: the alert's URL is data from outside. */
export function isAlertUrl(url: unknown): url is string {
    if (typeof url !== 'string') return false;
    try {
        const u = new URL(url);
        return u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname.endsWith('.github.com'));
    } catch {
        return false;
    }
}

const SEVERITY_WORDS: Readonly<Record<string, string>> = { critical: 'Critical', high: 'High', medium: 'Medium', moderate: 'Moderate', low: 'Low', warning: 'Warning', error: 'Error', note: 'Note' };

/** The severity as said: "High severity"; none said as such. */
export function severityWords(severity: string | null): string {
    if (!severity) return 'Severity not given';
    return `${SEVERITY_WORDS[severity.toLowerCase()] ?? severity} severity`;
}

/** What the notice says beside the alert: GitHub's word first; the agent's word beside it, never instead of it. */
export function securityStateLine(alert: Pick<SecurityAlert, 'handled' | 'github'>): string | null {
    const mark = alert.handled;
    const said = mark ? (mark.note.trim() || `${mark.verb} it`) : null;
    if (alert.github?.state === 'closed') return `Closed on GitHub (${alert.github.reason ?? 'closed'})${mark ? ` · ${mark.by}: ${said}` : ''}`;
    return mark ? `${mark.by} says: ${said} (still open on GitHub)` : null;
}

export function securityDeckItem(alert: SecurityAlert): DeckItem {
    const closed = alert.github?.state === 'closed';
    const handled = securityStateLine(alert);
    return {
        id: securityDeckId(alert),
        source: 'genie',
        // ACTION NEEDED until GitHub says it is closed: an agent's word alone never makes it only tell.
        notice: closed ? 'info' : 'action',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: `Security alert: ${alert.title}`,
        blocking: false,
        priority: closed ? 'normal' : 'high',
        at: alert.at,
        answer: {
            kind: 'inline',
            options: [
                { id: SECURITY_OPEN_OPTION, label: 'Open on GitHub', tone: 'ok' },
                { id: SECURITY_DISMISS_OPTION, label: 'Dismiss', tone: 'neutral' },
            ],
        },
        forwardedFrom: null,
        ...(isAlertUrl(alert.url) ? { link: alert.url } : {}),
        why: [`${severityWords(alert.severity)} · ${alert.repo ?? 'a watched repo'} · ${alert.ref}`, handled].filter((l) => l !== null).join('\n'),
        ...(handled ? { handled } : {}),
        ...(closed ? { closedOnGitHub: true } : {}),
    };
}

/** What the book keeps on disk: the alerts still waiting (or handled, not yet dismissed) and the ids put away. */
export interface SecurityNoticeFile { readonly alerts: readonly SecurityAlert[]; readonly dismissed: readonly string[] }

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);

function readMark(raw: unknown): HandledMark | null {
    if (raw === null || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const by = str(r.by, 100);
    const verb = str(r.verb, 40);
    if (by === null || verb === null) return null;
    return { by, verb, note: str(r.note, 300) ?? '', ...(typeof r.at === 'number' ? { at: r.at } : {}) };
}

/** One kept alert, read strictly: one that does not read, or whose link is not GitHub's page, is dropped. */
function readAlert(raw: unknown): SecurityAlert | null {
    if (raw === null || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const key = str(r.key, 300);
    const ref = str(r.ref, 200);
    const title = str(r.title, 500);
    if (key === null || ref === null || title === null || !isAlertUrl(r.url) || typeof r.at !== 'number') return null;
    // Its kind and number, else as its key says them (`owner/repo:<kind>:<n>`).
    const parts = key.split(':');
    const kind = kindOf(r.kind) ?? kindOf(parts[1]);
    if (kind === null) return null;
    const n = typeof r.number === 'number' ? r.number : Number(parts[2]);
    const g = r.github as { state?: unknown; reason?: unknown } | null | undefined;
    const github: GithubAlertState | null = g && (g.state === 'open' || g.state === 'closed') ? { state: g.state, reason: str(g.reason, 100) } : null;
    return { key, kind, number: Number.isInteger(n) && n > 0 ? n : null, ref, title, repo: str(r.repo, 200), severity: str(r.severity, 40), url: r.url, at: r.at, handled: readMark(r.handled), github };
}

/**
 * genie-host's alerts: one notice per alert however often it is heard; Dismiss puts it away for good. KEPT ON DISK (`load` /
 * `save`): IssueWatch says an alert once, as it arrives, so one the person has not dealt with must survive a restart.
 */
export class SecurityNoticeBook {
    readonly #alerts = new Map<string, SecurityAlert>();
    readonly #dismissed = new Set<string>();
    readonly #listeners = new Set<() => void>();
    readonly #save: ((file: SecurityNoticeFile) => void) | null;

    constructor(ports: { load?: () => unknown; save?: (file: SecurityNoticeFile) => void; now?: () => number } = {}) {
        this.#save = ports.save ?? null;
        const kept = ports.load?.() as { alerts?: unknown; dismissed?: unknown } | null | undefined;
        for (const a of Array.isArray(kept?.alerts) ? kept.alerts : []) {
            const alert = readAlert(a);
            if (alert) this.#alerts.set(securityDeckId(alert), alert);
        }
        for (const id of Array.isArray(kept?.dismissed) ? kept.dismissed : []) if (typeof id === 'string') this.#dismissed.add(id);
    }

    /** New alerts; `true` when any was new. One already here, or dismissed, is not raised again. */
    add(alerts: readonly SecurityAlert[]): boolean {
        let added = false;
        for (const alert of alerts) {
            const id = securityDeckId(alert);
            if (this.#alerts.has(id) || this.#dismissed.has(id)) continue;
            this.#alerts.set(id, alert);
            added = true;
        }
        if (added) this.#changed();
        return added;
    }

    /** An agent handled the alert `ref` names: `false` when no alert here has that ref. */
    handled(ref: string, mark: HandledMark): { readonly key: string } | 'ambiguous' | null {
        const hit = [...this.#alerts.entries()].find(([, a]) => a.ref === ref);
        if (!hit) return null;
        this.#alerts.set(hit[0], { ...hit[1], handled: mark });
        this.#changed();
        return { key: hit[1].key };
    }

    /** What GitHub said of the alert `id`; `false` when it is not one here. */
    githubSays(id: string, state: GithubAlertState): boolean {
        const alert = this.#alerts.get(id);
        if (!alert) return false;
        if (alert.github?.state !== state.state || alert.github?.reason !== state.reason) {
            this.#alerts.set(id, { ...alert, github: state });
            this.#changed();
        }
        return true;
    }

    /**
     * RE-READ FROM GITHUB every alert it has not said is closed, one at a time (at most 20 a pass). A read that fails —
     * signed out, no permission, GitHub down — changes nothing: the alert keeps asking.
     */
    async recheck(read: (path: string) => Promise<unknown>, _keys?: readonly string[]): Promise<void> {
        const due = [...this.#alerts.entries()].filter(([, a]) => a.github?.state !== 'closed').slice(0, 20);
        for (const [id, alert] of due) {
            const path = githubAlertPath(alert);
            if (path === null) continue;
            try {
                const state = readGithubAlertState(alert.kind, await read(path));
                if (state) this.githubSays(id, state);
            } catch { /* not read: it keeps asking */ }
        }
    }

    // Tynn #1195, the shapes only.
    hand(_event: HandEvent): void {}
    unheld(): ReadonlySet<string> { return new Set(); }
    tick(): void {}

    dismiss(id: string): boolean {
        if (!this.#alerts.delete(id)) return false;
        this.#dismissed.add(id);
        this.#changed();
        return true;
    }

    /** The URL an alert's notice opens; `null` when it is not one here, or not GitHub's page. */
    url(id: string): string | null {
        const url = this.#alerts.get(id)?.url;
        return isAlertUrl(url) ? url : null;
    }

    items(): DeckItem[] {
        return [...this.#alerts.values()].map(securityDeckItem);
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #changed(): void {
        // The ids put away are kept, bounded: the newest 500 are enough that an alert IssueWatch says again is not raised again.
        this.#save?.({ alerts: [...this.#alerts.values()], dismissed: [...this.#dismissed].slice(-500) });
        for (const l of [...this.#listeners]) l();
    }
}
