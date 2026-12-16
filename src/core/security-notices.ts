import type { DeckItem } from './deck.js';
import type { IwItem } from './issue-watch.js';

/**
 * A SECURITY ALERT IS SOMETHING TO ACT ON, NEVER A CHIP THAT VANISHES (Tynn #1118; the owner, 2026-12-16: clicking the red
 * shield on the Dashboard cleared it and showed nothing — he had no idea what the alert was or how to act).
 *
 * Each NEW security alert IssueWatch hears (Dependabot, code scanning, secret scanning: `security.new`) is a notice of
 * Genie's own, ACTION NEEDED (Tynn #1068: a persistent toast with its own buttons — Open on GitHub, Dismiss — counted in
 * Needs you and the rail badge). An agent that handled it says so (`checkIssues` action `handled`); the notice then turns
 * INFO and says who did what: "tynn dismissed: test-only false positive". The person still sees it, and is not asked.
 *
 * Kept by genie-host while it runs (IssueWatch says an alert once, as it arrives). No React, no Electron.
 */
export const SECURITY_DECK_PREFIX = 'genie:security:';
export const SECURITY_OPEN_OPTION = 'open';
export const SECURITY_DISMISS_OPTION = 'dismiss';

/** What an agent did about an alert: who, the verb ("dismissed", "fixed"), and its words. */
export interface HandledMark { readonly by: string; readonly verb: string; readonly note: string; readonly at?: number }

export interface SecurityAlert {
    readonly key: string;
    /** `owner/repo#n`: the ref `checkIssues` lists, and the one an agent names when it says it handled it. */
    readonly ref: string;
    readonly title: string;
    readonly repo: string | null;
    readonly severity: string | null;
    readonly url: string;
    readonly at: number;
    readonly handled: HandledMark | null;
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

export function securityAlertOf(item: IwItem, at: number): SecurityAlert {
    return { key: item.key, ref: securityRef(item), title: item.title, repo: item.repo, severity: item.severity, url: item.url, at, handled: null };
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

export function securityDeckItem(alert: SecurityAlert): DeckItem {
    const handled = alert.handled ? handledLine(alert.handled) : null;
    return {
        id: securityDeckId(alert),
        source: 'genie',
        // ACTION NEEDED until an agent handled it; then it only tells.
        notice: handled ? 'info' : 'action',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: `Security alert: ${alert.title}`,
        blocking: false,
        priority: handled ? 'normal' : 'high',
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
    return { key, ref, title, repo: str(r.repo, 200), severity: str(r.severity, 40), url: r.url, at: r.at, handled: readMark(r.handled) };
}

/** Tynn #1118 (stub, red first): GitHub's own record of an alert. */
export type GithubAlertState = { readonly state: 'open' | 'closed'; readonly reason: string | null };
export function githubAlertPath(_alert: unknown): string | null { return null; }
export function readGithubAlertState(_kind: string, _body: unknown): GithubAlertState | null { return null; }

/**
 * genie-host's alerts: one notice per alert however often it is heard; Dismiss puts it away for good. KEPT ON DISK (`load` /
 * `save`): IssueWatch says an alert once, as it arrives, so one the person has not dealt with must survive a restart.
 */
export class SecurityNoticeBook {
    readonly #alerts = new Map<string, SecurityAlert>();
    readonly #dismissed = new Set<string>();
    readonly #listeners = new Set<() => void>();
    readonly #save: ((file: SecurityNoticeFile) => void) | null;

    constructor(ports: { load?: () => unknown; save?: (file: SecurityNoticeFile) => void } = {}) {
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
    handled(ref: string, mark: HandledMark): boolean {
        const hit = [...this.#alerts.entries()].find(([, a]) => a.ref === ref);
        if (!hit) return false;
        this.#alerts.set(hit[0], { ...hit[1], handled: mark });
        this.#changed();
        return true;
    }

    /** Tynn #1118 (stub, red first). */
    githubSays(_id: string, _state: GithubAlertState): boolean { return false; }
    /** Tynn #1118 (stub, red first). */
    async recheck(_read: (path: string) => Promise<unknown>): Promise<void> {}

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
