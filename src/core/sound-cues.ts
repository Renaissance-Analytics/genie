import { ALERT_KINDS, alertWaitsOnYou, legacySoundChoice, type AlertKind } from './alerts.js';
import { parseRoute } from './route.js';
import { severityWords, type SecurityAbout } from './security-notices.js';

/**
 * EVERY SOUND HAS A SIGHT (Tynn #1057; the owner, 2026-11-24: "genie event that makes a sound should have a visual
 * representation in the side bar and dashboard and workspace dashboard"; 2026-11-26: "I still have genie events that emit
 * sounds but with no visual cues").
 *
 * A CUE is what is left on screen of an event that sounds: an icon on the row of the agent or workspace it happened in
 * (the sidebar), and an entry in the Dashboard's activity and the workspace dashboard's. It is kept by the window, newest
 * first, at most {@link CUE_LOG}; this file is its rules and its looks. No React, no Electron.
 *
 * ## Which events
 *
 * Every row of Settings → Notifications & sounds (ALERT_KINDS) and the rate-limit alert (Tynn #748, its own sound): the
 * keys are DERIVED from ALERT_KINDS, so a sound added there has no look here until it is given one, and
 * test/sound-cues-1057.test.tsx fails until it is. An event is cued when its row is set to a sound — not None — whatever
 * the master switch, Do not disturb or the volume say: those decide what reaches the speakers, and the person this is for
 * may have the sound off, or be away from the speakers.
 *
 * ## Seen — the Deck's rule
 *
 * A cue stays until it is dealt with, and it can be dealt with where it is shown, without navigating (the Deck's
 * acceptance sentence, core/deck.ts): cleared in place on the Dashboard, one or all. Going to it sees it too — the
 * workspace pulse's rule (core/view-requests.ts `arrive`): arriving at a workspace sees what happened there, its agents'
 * included; opening an agent (its page, or its chat) sees that agent's. The Dashboard itself sees nothing: being on the
 * board is not having read the strip.
 */
export type CueKind = AlertKind | 'ratelimit';

/** needs: someone waits on you · bad: something broke or stopped on its own · ok: done, up · info: it did something · muted: background. */
export type CueTone = 'needs' | 'bad' | 'ok' | 'info' | 'muted';

export interface CueLook {
    /** A name in renderer/icons.ts ICON_NAMES (icons over words: the owner's rule). */
    readonly icon: string;
    readonly tone: CueTone;
}

/** Every sound event key: each Notifications & sounds row, then the rate-limit alert. */
export const CUE_KINDS: readonly CueKind[] = [...ALERT_KINDS.map((k) => k.kind), 'ratelimit'];

/** Each one's icon, one per kind so a glance tells them apart, and its tone. */
export const CUE_LOOK: Readonly<Record<CueKind, CueLook>> = {
    question: { icon: 'message-circle-question', tone: 'needs' },
    approval: { icon: 'hand', tone: 'needs' },
    broken: { icon: 'octagon-x', tone: 'bad' },
    limited: { icon: 'pause', tone: 'needs' },
    genieneeds: { icon: 'hand', tone: 'needs' },
    started: { icon: 'play', tone: 'ok' },
    replied: { icon: 'message-circle-reply', tone: 'info' },
    finished: { icon: 'circle-check-big', tone: 'ok' },
    thumbsup: { icon: 'thumbs-up', tone: 'ok' },
    stopped: { icon: 'circle-stop', tone: 'muted' },
    resumed: { icon: 'timer-reset', tone: 'ok' },
    edits: { icon: 'pencil', tone: 'info' },
    runs: { icon: 'square-terminal', tone: 'info' },
    reads: { icon: 'file-search', tone: 'muted' },
    fetches: { icon: 'globe', tone: 'info' },
    plans: { icon: 'list-checks', tone: 'info' },
    mail: { icon: 'mail', tone: 'needs' },
    agentmail: { icon: 'send', tone: 'info' },
    outsidemail: { icon: 'radio-tower', tone: 'info' },
    exits: { icon: 'circle-x', tone: 'bad' },
    siteup: { icon: 'server', tone: 'ok' },
    sitedown: { icon: 'server-off', tone: 'bad' },
    serviceup: { icon: 'database', tone: 'ok' },
    flowdone: { icon: 'workflow', tone: 'ok' },
    ghissue: { icon: 'circle-dot', tone: 'info' },
    ghpr: { icon: 'git-pull-request', tone: 'info' },
    ghsecurity: { icon: 'shield-alert', tone: 'bad' },
    ghci: { icon: 'bug', tone: 'bad' },
    ratelimit: { icon: 'gauge', tone: 'needs' },
};

/** What a kind is called on its tooltip: the alert's own verb (the toast's), the rate-limit alert's name. */
export function cueVerb(kind: CueKind): string {
    return kind === 'ratelimit' ? 'Rate limit' : ALERT_KINDS.find((k) => k.kind === kind)?.verb ?? kind;
}

export interface SoundCue {
    readonly id: string;
    readonly kind: CueKind;
    /** The workspace it happened in; `null` = none (a shared service, the toolchain, a rate limit, GitHub's news of a project with no workspace here). */
    readonly workspaceId: string | null;
    /** The agent it was; `null` = no agent's. */
    readonly agentId: string | null;
    /** Who, in words: the agent's name, else what raised it (Toolchain); `null` = nobody to name. */
    readonly who: string | null;
    /** One line: what happened. */
    readonly detail: string;
    readonly at: number;
    readonly seen: boolean;
    /** This person took it off their Activity list (Tynn #1481). It is seen as well. */
    readonly cleared?: true | undefined;
    /** What it is about, to show when its chip is opened (Tynn #1118): a security alert's title, repo, severity and link. */
    readonly about?: readonly CueAbout[] | undefined;
    /**
     * WHAT IT WAS ABOUT, IN WORDS (Tynn #1134, the Activity tab's Context column), captured when the cue is made from what the
     * window knew then: a reply's first line, a plan's step, a flow's result. Absent = nothing more than its detail is known.
     */
    readonly context?: string | undefined;
    /** A plan's step (`3/6`), drawn before its context. */
    readonly step?: string | undefined;
    /** What it was, by name, beside the event ("Flow ran · Nightly suite"): a flow's name. */
    readonly what?: string | undefined;
    /** The Deck item it came from (a question, an approval, Genie's own ask): the Activity row asks whether it still waits. */
    readonly deckId?: string | undefined;
    /** Mail of another PERSON's agent (Tynn #1268), not of one on the owner's other workstation. */
    readonly person?: true | undefined;
}

/** A thing a cue is about, said and linked (Tynn #1118): today a security alert (core/security-notices.ts). */
export type CueAbout = SecurityAbout;

export type SoundCues = readonly SoundCue[];
export type NewCue = Omit<SoundCue, 'seen' | 'cleared'>;
export const NO_CUES: SoundCues = Object.freeze([]);

/**
 * How many the window keeps: the newest, seen or not. The Dashboard's Activity tab lists them all (Tynn #1134: it is the
 * history); a workspace dashboard's log is cut from these.
 */
export const CUE_LOG = 200;

/** A cue's place: a workspace (its agents' included), one agent, or the machine (no workspace, no agent). */
export type CueWhere = { readonly workspaceId: string } | { readonly agentId: string } | 'machine';

export function addCue(cues: SoundCues, cue: NewCue): SoundCues {
    return [{ ...cue, seen: false }, ...cues.filter((c) => c.id !== cue.id)].slice(0, CUE_LOG);
}

/** The ones `which` picks marked seen; the same list back when none of them was unseen, so nothing re-renders. */
function see(cues: SoundCues, which: (c: SoundCue) => boolean): SoundCues {
    if (!cues.some((c) => !c.seen && which(c))) return cues;
    return cues.map((c) => (!c.seen && which(c) ? { ...c, seen: true } : c));
}

/** The person is at `route`: a workspace's page sees what happened there; an agent's page sees that agent's. */
export function seeRoute(cues: SoundCues, route: string): SoundCues {
    const at = parseRoute(route);
    if (at.surface === 'workspace') return see(cues, (c) => c.workspaceId === at.workspaceId);
    if (at.surface === 'agent') return seeAgent(cues, at.agentId);
    return cues;
}

/** The agent's chat or page was opened. */
export function seeAgent(cues: SoundCues, agentId: string): SoundCues {
    return see(cues, (c) => c.agentId === agentId);
}

export function seeCue(cues: SoundCues, id: string): SoundCues {
    return see(cues, (c) => c.id === id);
}

export function seeAll(cues: SoundCues): SoundCues {
    return see(cues, () => true);
}

function isAt(c: SoundCue, where: CueWhere): boolean {
    if (where === 'machine') return c.workspaceId === null && c.agentId === null;
    if ('agentId' in where) return c.agentId === where.agentId;
    return c.workspaceId === where.workspaceId;
}

/** What is unseen, newest first: everywhere, or at one place. */
export function unseenCues(cues: SoundCues, where?: CueWhere): SoundCue[] {
    return cues.filter((c) => !c.seen && (where === undefined || isAt(c, where)));
}

/** The newest unseen at a place: what its sidebar row shows. */
export function latestUnseen(cues: SoundCues, where: CueWhere): SoundCue | null {
    return cues.find((c) => !c.seen && isAt(c, where)) ?? null;
}

/** A workspace dashboard's activity: what happened in it and what happened to the whole machine, seen ones too, newest first. */
export function workspaceLog(cues: SoundCues, workspaceId: string, n = 12): SoundCue[] {
    return cues.filter((c) => c.workspaceId === workspaceId || (c.workspaceId === null && c.agentId === null)).slice(0, n);
}

/**
 * Whether an event of `kind` is cued. What waits on the person always is (alertWaitsOnYou, Tynn #1118: a real security
 * alert with its sound None left no chip); anything else when its row is set to a sound (not None). The master switch,
 * DND and volume are the speakers'.
 */
export function cueWanted(kind: AlertKind, settings: Readonly<Record<string, boolean | string | undefined>>): boolean {
    const def = ALERT_KINDS.find((k) => k.kind === kind);
    if (!def) return false;
    if (alertWaitsOnYou(kind)) return true;
    const raw = settings[`sound_${kind}`];
    const value = raw === undefined ? def.sound : legacySoundChoice(`sound_${kind}`, raw);
    return value !== 'off';
}

/** What `genie:action` carries, as far as a cue reads it. */
export interface CueAction {
    readonly agentId: string | null;
    readonly kind: string;
    readonly workspaceId?: string | undefined;
    readonly title?: string | undefined;
    readonly body?: string | undefined;
    readonly reason?: string | undefined;
    readonly tool?: string | undefined;
    /** A security sound's alerts (Tynn #1118; read strictly in main, core/issue-watch-signal.ts). */
    readonly alerts?: readonly CueAbout[] | undefined;
    /** What it was about, in words, when the host said it (a flow's result, Tynn #1134). */
    readonly context?: string | undefined;
    /** Mail from another workstation (Tynn #1111): its id here, and its sender as a person reads it. */
    readonly id?: string | undefined;
    readonly from?: string | undefined;
    /** ...from another PERSON's agent (Tynn #1268). */
    readonly person?: boolean | undefined;
}

export interface CueAgent {
    readonly id: string;
    readonly name: string;
    readonly workspaceId: string;
    /** The first line of its last answer, as its row shows it now (Tynn #1134); absent = none. */
    readonly reply?: string | undefined;
    /** Its plan's current step and what it is, as its row shows it now (Tynn #1134); absent = none. */
    readonly plan?: { readonly step: string | null; readonly text: string } | undefined;
}

/** What a cue reads of an agent's Dashboard row (Tynn #1134): who it is, its last answer's first line, its plan's step. */
export function cueAgentOf(row: {
    readonly id: string; readonly name: string; readonly workspaceId: string;
    readonly delivery?: { readonly kind: string; readonly main: string } | null | undefined;
    readonly step?: string | null | undefined;
    readonly target?: string | null | undefined;
}): CueAgent {
    const reply = row.delivery?.kind === 'answer' ? row.delivery.main.split('\n').map((l) => l.trim()).find((l) => l !== '') : undefined;
    return {
        id: row.id, name: row.name, workspaceId: row.workspaceId,
        ...(reply ? { reply } : {}),
        ...(row.target ? { plan: { step: row.step ?? null, text: row.target } } : {}),
    };
}

/** What a cue of `kind` says of `agent` beyond its event (Tynn #1134): a reply's first line; a plan update's step and target. */
function agentContext(kind: string, agent: CueAgent | undefined): { context?: string; step?: string } {
    if (!agent) return {};
    if ((kind === 'replied' || kind === 'finished') && agent.reply) return { context: agent.reply };
    if (kind === 'plans' && agent.plan) return { context: agent.plan.text, ...(agent.plan.step ? { step: agent.plan.step } : {}) };
    return {};
}

const isAlertKind = (kind: string): kind is AlertKind => ALERT_KINDS.some((k) => k.kind === kind);

/**
 * The cue of an action the window was sent (App's `onAction`): the rate-limit alert, or an action of a sound row — an
 * agent's on that agent and its workspace, an agentless thing on the workspace it names, or on none. Anything else is not
 * a sound and has no cue.
 */
export function cueOfAction(action: CueAction, agents: readonly CueAgent[], at: number, id: string): NewCue | null {
    if (action.kind === 'limit-alert') {
        return { id, kind: 'ratelimit', workspaceId: null, agentId: null, who: null, detail: action.title || cueVerb('ratelimit'), at };
    }
    if (!isAlertKind(action.kind)) return null;
    const agent = action.agentId === null ? undefined : agents.find((a) => a.id === action.agentId);
    const workspaceId = agent?.workspaceId ?? (typeof action.workspaceId === 'string' && action.workspaceId !== '' ? action.workspaceId : null);
    const said = action.reason ?? action.tool;
    return {
        // One message is one event (Tynn #1111): heard twice, it is the same cue.
        id: action.kind === 'outsidemail' && action.id ? `mail:${action.id}` : id,
        kind: action.kind,
        workspaceId,
        agentId: action.agentId,
        who: agent?.name ?? null,
        detail: said ? `${cueVerb(action.kind)}: ${said}` : action.alerts?.length ? `${cueVerb(action.kind)}: ${action.alerts[0]!.title}${action.alerts.length > 1 ? ` (+${action.alerts.length - 1} more)` : ''}` : cueVerb(action.kind),
        at,
        ...(action.alerts?.length ? { about: action.alerts } : {}),
        ...(action.kind === 'outsidemail' && action.person === true ? { person: true as const } : {}),
        // What the host said it was (a flow's name and result), else what the agent's row says now (Tynn #1134).
        ...(typeof action.title === 'string' && action.title !== '' ? { what: action.title } : {}),
        ...(typeof action.context === 'string' && action.context !== '' ? { context: action.context } : action.kind === 'outsidemail' && action.from ? { context: `From ${action.from}` } : action.alerts?.length === 1 ? { context: aboutLine(action.alerts[0]!) } : agentContext(action.kind, agent)),
    };
}

/** One alert on its row (Tynn #1195): its repo and number, and how severe (its title is the row's own text). */
const aboutLine = (a: CueAbout): string => `${a.ref} · ${severityWords(a.severity)}`;

/** The workspace an alert names, when it names one: `—` is none, and so is the toolchain's. */
const NO_WORKSPACE = new Set(['—', '']);

/** The cue of a Deck or board alert (core/alert-diff.ts) or the toolchain's: on the agent that raised it, if any. */
export function cueOfAlert(alert: { kind: AlertKind; workspace: string; agent: string; detail: string; agentId?: string | null | undefined; deckId?: string | undefined }, at: number, id: string): NewCue {
    return {
        id,
        kind: alert.kind,
        workspaceId: NO_WORKSPACE.has(alert.workspace) ? null : alert.workspace,
        agentId: alert.agentId ?? null,
        who: alert.agent === '—' ? null : alert.agent,
        detail: alert.detail,
        at,
        ...(alert.deckId ? { deckId: alert.deckId } : {}),
    };
}

/**
 * WHAT HAPPENED, IN A FEW WORDS (Tynn issue #771; the owner, 2026-11-30, of a row of chips each only an icon and an age:
 * "this is not helpful at all"). What a chip says after its subject: "atlas · Replied", "Fancy · Flow ran". One per kind,
 * typed as a Record so a kind added to ALERT_KINDS has no chip words until it is given some.
 */
const CUE_EVENT: Readonly<Record<CueKind, string>> = {
    question: 'Asks you',
    approval: 'Waits for approval',
    broken: 'Broke',
    limited: 'Paused by a limit',
    genieneeds: 'Needs you to act',
    started: 'Started',
    replied: 'Replied',
    finished: 'Finished',
    thumbsup: 'Ready',
    stopped: 'Stopped',
    resumed: 'Resumed',
    edits: 'Edited files',
    runs: 'Ran commands',
    reads: 'Read files',
    fetches: 'Fetched the web',
    plans: 'Updated its plan',
    mail: 'Mail for you',
    agentmail: 'Wrote to an agent',
    outsidemail: 'Mail from another workstation',
    exits: 'Process exited',
    siteup: 'Site up',
    sitedown: 'Site down',
    serviceup: 'Service started',
    flowdone: 'Flow ran',
    ghissue: 'New issue',
    ghpr: 'New PR',
    ghsecurity: 'Security alert',
    ghci: 'CI failed',
    ratelimit: 'Limit alert',
};

export function cueEvent(kind: CueKind): string {
    return CUE_EVENT[kind];
}

/** The words of one cue: its kind's, except that another person's agent's mail says whose it is (Tynn #1268). */
export function eventOf(cue: Pick<SoundCue, 'kind' | 'person'>): string {
    return cue.kind === 'outsidemail' && cue.person ? 'Mail from another person’s agent' : cueEvent(cue.kind);
}

/** The names a chip's subject is read from at draw time: an agent the roster learned after its cue was kept is named too. */
export interface CueNames {
    readonly agents?: Readonly<Record<string, string>> | undefined;
    readonly workspaces?: Readonly<Record<string, string>> | undefined;
}

/**
 * GENIE'S OWN WORKSPACES ARE INTERNAL (Tynn #1141, issue #828): Genie's OS agent lives in `__genie__` (core/os-agent.ts
 * OS_WORKSPACE) and Genie 1's in `__system__` (core/v1-import.ts). Every reserved id has this `__…__` form; none is a
 * workspace of the person's, so none is ever in the names a window knows, and a raw fallback drew `__gen…` on the
 * Activity tab for each of Genie's own Deck items.
 */
const INTERNAL_WORKSPACE = /^__.+__$/;

/** A workspace, in words: Genie's own internal ones are "Genie"; the person's are their name (the id only if none is known). */
export function cueWorkspaceName(workspaceId: string, names: CueNames = {}): string {
    if (INTERNAL_WORKSPACE.test(workspaceId)) return 'Genie';
    return names.workspaces?.[workspaceId] ?? workspaceId;
}

/** What IssueWatch says of GitHub: GitHub raised it, whatever workspace it is about. */
export const GITHUB_KINDS: ReadonlySet<CueKind> = new Set(['ghissue', 'ghpr', 'ghsecurity', 'ghci']);

/**
 * WHO OR WHERE A CUE IS ABOUT, in words: its agent's name, else GitHub where its watch raised it, else its workspace's, else what
 * raised it — the accounts' rate-limit alert, else Genie itself. Never blank: a chip with no subject is what #771 was.
 */
export function cueSubject(cue: SoundCue, names: CueNames = {}): string {
    const agent = cue.agentId ? names.agents?.[cue.agentId] : undefined;
    if (agent) return agent;
    if (cue.who) return cue.who;
    if (GITHUB_KINDS.has(cue.kind)) return 'GitHub';
    if (cue.workspaceId) return cueWorkspaceName(cue.workspaceId, names);
    if (cue.kind === 'ratelimit') return 'Accounts';
    return 'Genie';
}

/** One chip: every cue of one kind on one subject, newest first. */
export interface CueGroup {
    readonly key: string;
    readonly kind: CueKind;
    readonly subject: string;
    readonly event: string;
    readonly count: number;
    /** How many of them are unseen (a workspace dashboard's log keeps seen ones, dimmed). */
    readonly unseen: number;
    /** The newest: what the chip opens, and its age. */
    readonly newest: SoundCue;
    readonly ids: readonly string[];
}

/**
 * THE ROW'S CHIPS (Tynn issue #771): the cues grouped by kind and subject — an agent's by the agent, else a workspace's by
 * the workspace, else by what raised it — in the order of each group's newest. Sixty flow runs on one workspace are one
 * chip that says so, with 60 beside it.
 */
export function groupCues(list: readonly SoundCue[], names: CueNames = {}): CueGroup[] {
    const groups = new Map<string, { kind: CueKind; subject: string; cues: SoundCue[] }>();
    for (const cue of list) {
        const subject = cueSubject(cue, names);
        const place = cue.agentId ? `agent:${cue.agentId}` : cue.workspaceId ? `workspace:${cue.workspaceId}` : `machine:${subject}`;
        const key = `${cue.kind}${cue.person ? ':person' : ''}|${place}`;
        const group = groups.get(key);
        if (group) group.cues.push(cue);
        else groups.set(key, { kind: cue.kind, subject, cues: [cue] });
    }
    return [...groups.entries()]
        .map(([key, g]) => {
            const cues = [...g.cues].sort((a, b) => b.at - a.at);
            return { key, kind: g.kind, subject: g.subject, event: eventOf(cues[0]!), count: cues.length, unseen: cues.filter((c) => !c.seen).length, newest: cues[0]!, ids: cues.map((c) => c.id) };
        })
        .sort((a, b) => b.newest.at - a.newest.at);
}

/** These cues marked seen (one chip's, cleared where it is shown). */
export function seeCues(cues: SoundCues, ids: readonly string[]): SoundCues {
    const which = new Set(ids);
    return see(cues, (c) => which.has(c.id));
}

/** "3 min ago", short: what a cue's entry says beside it. */
export function cueAge(at: number, now: number): string {
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 60) return 'now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
}
