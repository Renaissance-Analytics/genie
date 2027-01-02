import type { DeckItem } from './deck.js';
import type { IwItem } from './issue-watch.js';

/**
 * A SECURITY ALERT GOES TO THE AGENTS; THE PERSON IS ASKED ONLY WHEN IT NEEDS THEM (Tynn #1195; the owner, 2026-12-23, of a
 * stack of "Needs you" toasts for dependency alerts the agents had already been given to fix).
 *
 * Each NEW security alert IssueWatch hears (Dependabot, code scanning, secret scanning: `security.new`) is kept here UNTIL
 * GITHUB SAYS IT IS CLOSED (fixed or dismissed there), read back from GitHub itself (Tynn #1118: an alert is never lost). It
 * is LISTED: its Activity row says what it is, which agent has it, and that it is still open. No toast, no count.
 *
 * It ASKS THE PERSON (a toast of Genie's own, counted in Needs you: Tynn #1068) only while {@link securityAskReason} has a
 * reason: it is a leaked secret; an agent says it needs the person; no agent could be handed it; or it is still open after a
 * day of its workspace awake, and then the notice says when it arrived (Tynn #1693). Several asking at once are ONE notice with
 * a list ({@link securityGroupItem}).
 *
 * WHO HAS IT is a fact of IssueWatch's delivery (main/issue-watch-delivery.ts `onHand`), never a guess: an agent told in a
 * turn that ended well has it. An agent in manual mode is told "do not act on it", so it is not one that has it.
 *
 * An agent's word closes nothing (`checkIssues` action `handled`): it stands beside the alert — "tynn says: test-only false
 * positive (still open on GitHub)" — and Genie re-reads the alert from GitHub at once. GitHub that cannot be read (signed
 * out, no permission) closes nothing. One GitHub had closed and says is open again is a new alert: who had it and what was
 * said of it before are not said of it now.
 *
 * ONLY FOR A WORKSPACE THAT IS AWAKE HERE (Tynn #1662; the owner, 2026-12-30). Tynn sends every project of the person, also those
 * whose workspace sleeps here or is not here at all. An alert of such a project alone is kept `away`: not listed, not asking, given
 * to no agent, and nothing is said of it on GitHub or Tynn. When one of its projects has an awake workspace it is back: the agents
 * come first, as for a new one ({@link SecurityNoticeBook.here}). ITS DAY IS THE TIME IT WAS HERE (Tynn #1693): a night asleep is not
 * counted, and waking does not start the day anew, so an alert an agent has and leaves open reaches the person.
 *
 * Kept by genie-host while it runs (IssueWatch says an alert once, as it arrives). No React, no Electron.
 */
export const SECURITY_DECK_PREFIX = 'genie:security:';
export const SECURITY_OPEN_OPTION = 'open';
export const SECURITY_DISMISS_OPTION = 'dismiss';
/** The one notice several asking alerts share. Not an alert's id: those are `owner/repo:kind:n`. */
export const SECURITY_GROUP_DECK_ID = `${SECURITY_DECK_PREFIX}asking`;

/** Still open on GitHub after this long here, whoever has it: the person is asked. */
export const SECURITY_OVERDUE_MS = 24 * 3_600_000;
/** An agent it waits for may be mid-turn, paused by a limit or not started yet: this long, then nobody has it. */
export const SECURITY_HAND_WAIT_MS = 3_600_000;
/** Another workspace watching the same repo hears it on its own push: this long before "no agent" is said. */
export const SECURITY_NOBODY_MS = 60_000;
/** A kept alert that says no project (an earlier Genie wrote it) waits this long for Tynn to say whose it is; then it is shown. */
export const SECURITY_UNPLACED_MS = 60_000;
/** A closed alert leaves the list this long after it arrived: its Activity row is gone by then too. */
const SECURITY_CLOSED_KEEP_MS = 7 * 86_400_000;

/** The outcome an agent names when only the person can deal with an alert (`checkIssues` handled). */
export const NEEDS_PERSON = 'needs-person';

/** An agent and an alert: `queued` for it, being given to it now (`giving`), or told in a turn that ended well (`has`). */
export type HandStage = 'queued' | 'giving' | 'has';
export interface AlertHand { readonly id: string; readonly name: string; readonly stage: HandStage; readonly at: number }
/** What the delivery says of some alerts and one agent; `dropped` = it will not get them. */
export interface HandEvent { readonly keys: readonly string[]; readonly agent: { readonly id: string; readonly name: string }; readonly stage: HandStage | 'dropped' }

/** What an agent did about an alert: who, the verb ("dismissed", "fixed", {@link NEEDS_PERSON}), and its words. */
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
    /** What GitHub said when last read; `null` = not read yet (it counts as open). */
    readonly github: GithubAlertState | null;
    /** The agents it was handed to, by the delivery's word. Absent = none. */
    readonly hands?: readonly AlertHand[];
    /** The Tynn projects it was heard or listed for. Absent = not said: an earlier Genie kept it. */
    readonly projects?: readonly string[];
    /** None of its projects has an awake workspace here. */
    readonly away?: true;
    /** When it went `away`. Absent on one that is away = it was never here. */
    readonly awayAt?: number;
    /** Its day counts from here: when it arrived, later by all the time it was `away`. Absent = never away. */
    readonly since?: number;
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

export function securityAlertOf(item: IwItem, at: number, projectId?: string): SecurityAlert {
    return { ...(projectId === undefined ? {} : { projects: [projectId] }), key: item.key, kind: kindOf(item.kind) ?? 'code-scanning', number: item.number, ref: securityRef(item), title: item.title, repo: item.repo, severity: item.severity, url: item.url, at, handled: null, github: null };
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

const and = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

const OPEN_TOO = ' (still open on GitHub)';

/** What is said beside the alert: GitHub's word first; an agent's word beside it, never instead of it; else who has it. */
export function securityStateLine(alert: Pick<SecurityAlert, 'handled' | 'github' | 'hands'>): string | null {
    const mark = alert.handled;
    const said = mark ? (mark.note.trim() || `${mark.verb} it`) : null;
    if (alert.github?.state === 'closed') return `Closed on GitHub (${alert.github.reason ?? 'closed'})${mark ? ` · ${mark.by}: ${said}` : ''}`;
    if (mark) return mark.verb === NEEDS_PERSON ? `${mark.by} needs you: ${said}${OPEN_TOO}` : `${mark.by} says: ${said}${OPEN_TOO}`;
    const at = (stage: HandStage): string[] => (alert.hands ?? []).filter((h) => h.stage === stage).map((h) => h.name);
    const has = at('has');
    if (has.length > 0) return `${and(has)} ${has.length === 1 ? 'has' : 'have'} it${OPEN_TOO}`;
    const giving = at('giving');
    if (giving.length > 0) return `Told ${and(giving)}${OPEN_TOO}`;
    const queued = at('queued');
    return queued.length > 0 ? `Waiting for ${and(queued)}${OPEN_TOO}` : null;
}

/** Its day is over. When it arrived is said by the window, from {@link DeckItem.arrivedAt}. */
const STILL_OPEN = 'Still open on GitHub.';
const arrival = (alert: SecurityAlert, why: string | null): { readonly arrivedAt?: number } => (why === STILL_OPEN ? { arrivedAt: alert.at } : {});

/**
 * WHY THE PERSON IS ASKED ABOUT IT, in one line; `null` = they are not (Tynn #1195). `offeredAt`: when this genie-host's agents
 * were offered it; `null` = not yet (kept from before a start, and Tynn has not listed it), so nobody can say no agent takes it.
 */
export function securityAskReason(alert: SecurityAlert, now: number, offeredAt: number | null): string | null {
    if (alert.github?.state === 'closed') return null;
    if (alert.kind === 'secret-scanning') return 'A secret was leaked. Revoke it where it was issued.';
    if (alert.handled?.verb === NEEDS_PERSON) return `${alert.handled.by} needs you: ${alert.handled.note.trim()}`;
    if (now - Math.max(alert.at, alert.since ?? 0) >= SECURITY_OVERDUE_MS) return STILL_OPEN;
    const hands = alert.hands ?? [];
    if (hands.some((h) => h.stage !== 'queued' || now - h.at < SECURITY_HAND_WAIT_MS)) return null;
    if (hands.length > 0) return `${and(hands.map((h) => h.name))} could not be given it yet.`;
    return offeredAt === null || now - Math.max(alert.at, offeredAt) < SECURITY_NOBODY_MS ? null : 'No agent here was asked to fix it.';
}

const place = (alert: SecurityAlert): string => `${severityWords(alert.severity)} · ${alert.repo ?? 'a watched repo'} · ${alert.ref}`;

/**
 * An alert as an item. `asks` is why the person is asked: then it is ACTION NEEDED, a toast. Without one, or `grouped` under
 * the one notice that asks for several, it is only listed: no toast, no count, and no Dismiss (it stays until GitHub closes it).
 */
export function securityDeckItem(alert: SecurityAlert, asks: string | null, grouped = false): DeckItem {
    const closed = alert.github?.state === 'closed';
    const handled = securityStateLine(alert);
    const toast = asks !== null && !grouped;
    // What the reason already says is not said again.
    const beside = alert.handled?.verb === NEEDS_PERSON && alert.kind !== 'secret-scanning' ? null : handled?.startsWith('Waiting for ') ? null : asks === STILL_OPEN ? handled?.replace(OPEN_TOO, '') ?? null : handled;
    return {
        id: securityDeckId(alert),
        source: 'genie',
        notice: toast ? 'action' : 'info',
        ...(toast ? {} : { listed: asks !== null ? 'grouped' as const : 'quiet' as const }),
        // Open and Dismiss send nothing on, so nobody would read a note.
        noNote: true,
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: `Security alert: ${alert.title}`,
        blocking: false,
        priority: toast ? 'high' : 'normal',
        at: alert.at,
        answer: {
            kind: 'inline',
            options: [
                { id: SECURITY_OPEN_OPTION, label: 'Open on GitHub', tone: 'ok', ...(isAlertUrl(alert.url) ? { link: alert.url } : {}) },
                ...(toast ? [{ id: SECURITY_DISMISS_OPTION, label: 'Dismiss', tone: 'neutral' as const }] : []),
            ],
        },
        forwardedFrom: null,
        ...(isAlertUrl(alert.url) ? { link: alert.url } : {}),
        why: [asks, place(alert), beside].filter((l) => l !== null).join('\n'),
        ...arrival(alert, asks),
        ...(handled ? { handled } : {}),
        ...(closed ? { closedOnGitHub: true } : {}),
    };
}

/** One number for a set of ids, the same after a restart: an answer to a list that changed since is told apart by it. */
function revisionOf(ids: readonly string[]): number {
    let h = 0x811c9dc5;
    for (const c of [...ids].sort().join('\n')) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
    return h;
}

/** SEVERAL ALERTS ASKING ARE ONE NOTICE, never a stack of toasts (Tynn #1195): each with its page and why the person is needed. */
export function securityGroupItem(asking: readonly { readonly alert: SecurityAlert; readonly why: string }[]): DeckItem {
    return {
        id: SECURITY_GROUP_DECK_ID,
        source: 'genie',
        notice: 'action',
        noNote: true,
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: `${asking.length} security alerts need you`,
        blocking: false,
        priority: 'high',
        at: Math.min(...asking.map((a) => a.alert.at)),
        answer: { kind: 'inline', options: [{ id: SECURITY_DISMISS_OPTION, label: 'Dismiss all', tone: 'neutral' }] },
        forwardedFrom: null,
        // Dismiss all answers the list the person read: one that joined since is refused (main/deck-answer.ts).
        revision: revisionOf(asking.map((a) => a.alert.key)),
        lines: asking.map(({ alert, why }) => ({ label: alert.title, text: `${alert.ref} · ${severityWords(alert.severity)} · ${why}`, ...arrival(alert, why), ...(isAlertUrl(alert.url) ? { link: alert.url } : {}) })),
    };
}

/** What the book keeps on disk: the alerts GitHub has not closed (or closed lately) and the ids the person put away. */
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

/** The agents an alert was handed to, as kept. Only what ended well is a fact after a restart: a queue is lost with its host. */
function readHands(raw: unknown): AlertHand[] {
    return (Array.isArray(raw) ? raw : []).slice(0, 20).flatMap((h: unknown): AlertHand[] => {
        if (h === null || typeof h !== 'object') return [];
        const r = h as Record<string, unknown>;
        const id = str(r.id, 200);
        const name = str(r.name, 100);
        return id !== null && name !== null && r.stage === 'has' && typeof r.at === 'number' ? [{ id, name, stage: 'has', at: r.at }] : [];
    });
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
    const hands = readHands(r.hands);
    const projects = (Array.isArray(r.projects) ? r.projects : []).slice(0, 50).flatMap((p: unknown) => str(p, 200) ?? []);
    const where = { ...(projects.length > 0 ? { projects } : {}), ...(r.away === true ? { away: true as const, ...(typeof r.awayAt === 'number' ? { awayAt: r.awayAt } : {}) } : {}), ...(typeof r.since === 'number' ? { since: r.since } : {}) };
    return { ...where, key, kind, number: Number.isInteger(n) && n > 0 ? n : null, ref, title, repo: str(r.repo, 200), severity: str(r.severity, 40), url: r.url, at: r.at, handled: readMark(r.handled), github, ...(hands.length > 0 ? { hands } : {}) };
}

/**
 * genie-host's alerts: one per alert however often it is heard; Dismiss puts it away for good. KEPT ON DISK (`load` / `save`):
 * IssueWatch says an alert once, as it arrives, so one still open must survive a restart, with when it arrived (its day).
 */
export class SecurityNoticeBook {
    readonly #alerts = new Map<string, SecurityAlert>();
    readonly #dismissed = new Set<string>();
    readonly #listeners = new Set<() => void>();
    readonly #save: ((file: SecurityNoticeFile) => void) | null;
    readonly #now: () => number;
    /** When this host's agents were offered each. Of this run only: after a start it is not known until Tynn lists it. */
    readonly #offered = new Map<string, number>();
    /** Closed here and listed as open by Tynn: read from GitHub with the open ones until it says which. */
    readonly #listed = new Set<string>();
    readonly #reopened = new Set<(key: string) => void>();
    /** What asked when the listeners were last told: time alone changes it ({@link tick}). */
    #said = '';
    /** When each was last re-read from GitHub, in reads: the next pass begins with the one longest unread. */
    readonly #read = new Map<string, number>();
    #reads = 0;
    /** The Tynn projects with an awake workspace here; `null` = never said, and every alert is here. */
    #here: ReadonlySet<string> | null = null;
    readonly #began: number;

    constructor(ports: { load?: () => unknown; save?: (file: SecurityNoticeFile) => void; now?: () => number } = {}) {
        this.#save = ports.save ?? null;
        this.#now = ports.now ?? Date.now;
        this.#began = this.#now();
        const kept = ports.load?.() as { alerts?: unknown; dismissed?: unknown } | null | undefined;
        for (const a of Array.isArray(kept?.alerts) ? kept.alerts : []) {
            const alert = readAlert(a);
            if (alert) this.#alerts.set(securityDeckId(alert), alert);
        }
        for (const id of Array.isArray(kept?.dismissed) ? kept.dismissed : []) if (typeof id === 'string') this.#dismissed.add(id);
        this.#said = this.#asksNow();
    }

    /** New alerts; `true` when any is new here. One already here, or dismissed, is not raised again. */
    add(alerts: readonly SecurityAlert[]): boolean {
        let added = false, changed = false;
        for (const alert of alerts) {
            const id = securityDeckId(alert);
            if (this.#dismissed.has(id)) continue;
            if (this.#alerts.has(id)) {
                const settled = this.#belongs(id, alert.projects ?? []);
                if (settled !== 'same') changed = true;
                if (settled === 'back') added = true;
                continue;
            }
            const here = this.#isHere(alert) !== false;
            this.#alerts.set(id, here ? alert : { ...alert, away: true });
            changed = true;
            if (here) added = true;
        }
        // Heard as it arrives, it is offered to the agents at once.
        this.offered(alerts.map((a) => a.key));
        if (changed) this.#changed();
        return added;
    }

    /**
     * WHICH PROJECTS HAVE AN AWAKE WORKSPACE HERE, now (Tynn #1662): the alerts of the others go away, and those that are back are
     * answered by key. One nobody has yet said the project of stays as it is.
     */
    here(projects: ReadonlySet<string>): readonly string[] {
        this.#here = projects;
        const back: string[] = [];
        let changed = false;
        for (const [id, alert] of [...this.#alerts]) {
            const settled = this.#settle(id, alert);
            if (settled !== 'same') changed = true;
            if (settled === 'back') back.push(alert.key);
        }
        if (changed) this.#changed();
        return back;
    }

    /** `null` = its project is not known. */
    #isHere(alert: SecurityAlert): boolean | null {
        if (this.#here === null) return true;
        return (alert.projects ?? []).length === 0 ? null : alert.projects!.some((p) => this.#here!.has(p));
    }

    /** `counted`: how long it was here before is known. One of an earlier Genie's whose project is told only now is as one never here. */
    #settle(id: string, alert: SecurityAlert, counted = true): 'same' | 'changed' | 'back' {
        const here = this.#isHere(alert), { away, awayAt, ...rest } = alert, now = this.#now();
        if (here === null || here === (away !== true)) return 'same';
        if (!here) {
            this.#alerts.set(id, { ...rest, away: true, ...(counted ? { awayAt: now } : {}) });
            return 'changed';
        }
        this.#offered.delete(id);
        // The time away is taken out of its day, and out of the hour an agent it waits for has.
        const from = Math.max(rest.at, rest.since ?? 0), slept = Math.max(0, now - Math.max(from, awayAt ?? 0));
        const hands = rest.hands?.map((h) => (h.stage === 'has' ? h : { ...h, at: h.at + slept }));
        this.#alerts.set(id, { ...rest, since: from + slept, ...(hands ? { hands } : {}) });
        return 'back';
    }

    #belongs(id: string, projects: readonly string[]): 'same' | 'changed' | 'back' {
        const was = this.#alerts.get(id)!, more = projects.filter((p) => !(was.projects ?? []).includes(p));
        if (more.length === 0) return 'same';
        const alert = { ...was, projects: [...(was.projects ?? []), ...more] };
        this.#alerts.set(id, alert);
        const settled = this.#settle(id, alert, was.projects !== undefined);
        // One of an earlier Genie's whose project is told only now is read from GitHub as one that is back.
        return settled === 'same' ? (was.projects === undefined && this.#isHere(alert) === true ? 'back' : 'changed') : settled;
    }

    /** Listed, asking and given to agents: here, or not yet said whose it is for longer than a start takes. */
    #shown(alert: SecurityAlert): boolean {
        return this.#isHere(alert) ?? this.#now() - this.#began >= SECURITY_UNPLACED_MS;
    }

    /**
     * An agent's word on the alert `ref` names (its `owner/repo#n`, or its GitHub page): the alert's key; `null` when none
     * of its own here is it. GitHub numbers each kind by itself, so two open alerts can share a ref: `ambiguous`, never a guess.
     * `own`: which alerts are the agent's to answer for (Tynn #1762).
     */
    handled(ref: string, mark: HandledMark, own: (alert: SecurityAlert) => boolean = () => true): { readonly key: string } | 'ambiguous' | null {
        const hits = [...this.#alerts.entries()].filter(([, a]) => (a.ref === ref || a.url === ref) && own(a));
        const open = hits.filter(([, a]) => a.github?.state !== 'closed');
        if (open.length > 1) return 'ambiguous';
        const hit = open[0] ?? hits[0];
        if (!hit) return null;
        this.#alerts.set(hit[0], { ...hit[1], handled: mark });
        this.#changed();
        return { key: hit[1].key };
    }

    /** What the delivery says of an agent and some alerts; an alert not here is not changed. */
    hand(event: HandEvent): void {
        let changed = false;
        for (const key of event.keys) {
            const id = securityDeckId({ key });
            const alert = this.#alerts.get(id);
            if (!alert) continue;
            const was = (alert.hands ?? []).find((h) => h.id === event.agent.id);
            if (event.stage === 'dropped' ? !was : was?.stage === event.stage) continue;
            const others = (alert.hands ?? []).filter((h) => h.id !== event.agent.id);
            // Its first moment stays: told and refused again and again is one wait, not many.
            const hands = event.stage === 'dropped' ? others : [...others, { id: event.agent.id, name: event.agent.name, stage: event.stage, at: was?.at ?? this.#now() }];
            this.#alerts.set(id, { ...alert, hands });
            changed = true;
        }
        if (changed) this.#changed();
    }

    /** The open alerts no agent has or is waited for, and none has passed to the person: offered again when IssueWatch next lists them. */
    unheld(): ReadonlySet<string> {
        return new Set([...this.#alerts.values()].filter((a) => this.#shown(a) && a.github?.state !== 'closed' && a.handled?.verb !== NEEDS_PERSON && (a.hands ?? []).length === 0).map((a) => a.key));
    }

    /** Tynn's list came and its agents were offered what is on it: only now can it be said that no agent here was asked. */
    offered(keys: readonly string[]): void {
        for (const key of keys) {
            const id = securityDeckId({ key });
            const alert = this.#alerts.get(id);
            if (alert && !this.#offered.has(id)) this.#offered.set(id, this.#now());
        }
    }

    /** What Tynn lists as open for a project: the alerts among it that are closed here, or back, to be read from GitHub again. */
    listed(keys: readonly string[], projectId?: string): readonly string[] {
        const back: string[] = [];
        let changed = false;
        for (const key of projectId === undefined ? [] : keys) {
            const id = securityDeckId({ key });
            const settled = this.#alerts.has(id) ? this.#belongs(id, [projectId!]) : 'same';
            if (settled !== 'same') changed = true;
            if (settled === 'back') back.push(key);
        }
        if (changed) this.#changed();
        const fresh = keys.filter((key) => { const id = securityDeckId({ key }); return this.#alerts.get(id)?.github?.state === 'closed' && !this.#listed.has(id); });
        for (const key of fresh) this.#listed.add(securityDeckId({ key }));
        return [...new Set([...fresh, ...back])];
    }

    /** They left Tynn's list. */
    unlisted(keys: readonly string[]): void {
        for (const key of keys) this.#listed.delete(securityDeckId({ key }));
    }

    /** GitHub says an alert it had closed is open again. */
    onReopened(listener: (key: string) => void): () => void {
        this.#reopened.add(listener);
        return () => { this.#reopened.delete(listener); };
    }

    /** What GitHub said of the alert `id`; `false` when it is not one here. */
    githubSays(id: string, state: GithubAlertState): boolean {
        const alert = this.#alerts.get(id);
        if (!alert) return false;
        if (alert.github?.state === 'closed' && state.state === 'open') {
            const { hands, ...was } = alert;
            // An agent being given it now is given it as it is now; one that had it before does not have it.
            const giving = (hands ?? []).filter((h) => h.stage !== 'has');
            this.#listed.delete(id);
            if (was.away !== true) this.#offered.set(id, this.#now());
            this.#alerts.set(id, { ...was, at: this.#now(), handled: null, github: state, ...(giving.length > 0 ? { hands: giving } : {}) });
            this.#changed();
            for (const l of [...this.#reopened]) l(alert.key);
            return true;
        }
        if (alert.github?.state !== state.state || alert.github?.reason !== state.reason) {
            this.#alerts.set(id, { ...alert, github: state });
            this.#changed();
        }
        return true;
    }

    /**
     * RE-READ FROM GITHUB every alert it has not said is closed, and each closed one Tynn lists again, one at a time: at most
     * 20 a pass, the longest unread first;
     * or just `keys`. Those of sleeping workspaces are not in a pass. A read that fails — signed out, no permission, GitHub down — changes nothing: the alert stays open.
     */
    async recheck(read: (path: string) => Promise<unknown>, keys?: readonly string[]): Promise<void> {
        const open = [...this.#alerts.entries()].filter(([id, a]) => a.github?.state !== 'closed' || this.#listed.has(id));
        const due = keys ? open.filter(([, a]) => keys.includes(a.key)) : open.filter(([, a]) => this.#shown(a)).sort(([a], [b]) => (this.#read.get(a) ?? 0) - (this.#read.get(b) ?? 0)).slice(0, 20);
        for (const [id, alert] of due) {
            this.#read.set(id, ++this.#reads);
            const path = githubAlertPath(alert);
            if (path === null) continue;
            try {
                const state = readGithubAlertState(alert.kind, await read(path));
                if (state) this.githubSays(id, state);
            } catch { /* not read: it stays open */ }
        }
    }

    /** The person puts an alert away for good; the shared notice's Dismiss all, each one it lists. */
    dismiss(id: string): boolean {
        const ids = id === SECURITY_GROUP_DECK_ID ? this.#asking().map((a) => securityDeckId(a.alert)) : [id];
        const gone = ids.filter((i) => this.#alerts.delete(i));
        if (gone.length === 0) return false;
        for (const i of gone) { this.#dismissed.add(i); this.#forget(i); }
        this.#changed();
        return true;
    }

    /** Time passed: an alert may ask now that did not (its day is over), and one closed long ago leaves. */
    tick(): void {
        const old = [...this.#alerts.entries()].filter(([, a]) => a.github?.state === 'closed' && this.#now() - a.at >= SECURITY_CLOSED_KEEP_MS);
        for (const [id] of old) { this.#alerts.delete(id); this.#forget(id); }
        if (old.length > 0) this.#changed();
        else if (this.#asksNow() !== this.#said) this.#tell();
    }

    #forget(id: string): void {
        this.#read.delete(id);
        this.#offered.delete(id);
        this.#listed.delete(id);
    }

    #asking(): { alert: SecurityAlert; why: string }[] {
        const now = this.#now();
        return [...this.#alerts.values()].filter((a) => this.#shown(a)).flatMap((alert) => { const why = securityAskReason(alert, now, this.#offered.get(securityDeckId(alert)) ?? null); return why === null ? [] : [{ alert, why }]; });
    }

    #asksNow(): string {
        return JSON.stringify(this.#asking().map((a) => [a.alert.key, a.why]));
    }

    /** The URL an alert's notice opens; `null` when it is not one here, or not GitHub's page. */
    url(id: string): string | null {
        const url = this.#alerts.get(id)?.url;
        return isAlertUrl(url) ? url : null;
    }

    items(): DeckItem[] {
        const asking = this.#asking();
        const why = new Map(asking.map((a) => [a.alert.key, a.why]));
        const grouped = asking.length > 1;
        return [...(grouped ? [securityGroupItem(asking)] : []), ...[...this.#alerts.values()].filter((a) => this.#shown(a)).map((a) => securityDeckItem(a, why.get(a.key) ?? null, grouped))];
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #changed(): void {
        // The ids put away are kept, bounded: the newest 500 are enough that an alert IssueWatch says again is not raised again.
        this.#save?.({ alerts: [...this.#alerts.values()], dismissed: [...this.#dismissed].slice(-500) });
        this.#tell();
    }

    #tell(): void {
        this.#said = this.#asksNow();
        for (const l of [...this.#listeners]) l();
    }
}
