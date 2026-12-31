import type { AccountKeyState } from './account-key.js';
import { accountPayment } from './account-payment.js';
import type { AccountMethod } from './accounts.js';
import type { MoveAfter } from './account-move.js';
import type { MoveHold } from './move-hold.js';
import type { AccountHeadroom } from './headroom-board.js';
import { withRefusal, type Headroom, type RefusedWindow, type WindowReading } from './headroom.js';
import { planName } from './plan-name.js';
import type { SwitchOffer } from './switch-offer.js';
import type { ClaudeAccountLive } from './claude-accounts.js';
import { cloudWhere, type CloudPlace, type CloudTestState } from './cloud-accounts.js';
import { homeOtherAccount, nobodySignedIn, USAGE_FAILURE } from './usage-failure.js';
import type { UsageProbeState } from './usage-probe.js';

/**
 * THE ACCOUNTS A WINDOW IS SHOWN (Tynn #483, Accounts S10). One active account per provider is signed in on the host and every
 * agent of the provider uses it (Tynn #751/#753); Genie keeps each known account's last readings so the person can juggle
 * limits. Per provider: every known account, the active one first; its plan (the identity's, else the reading's, else
 * unknown: never a guess); and its windows, EXACTLY the ones ITS OWN readings reported, in the provider's order (Tynn #1070:
 * accounts are not one shape; one has no 5 h window, another a per-model weekly cap), one past its reset reading Refreshed. An
 * account never read has no windows and `read: false`: its usage is unknown, never another account's. A provider nobody has used here (no account with an email or a reading) is
 * left out, so a provider the person never signed in to draws no chip. An account with no email, no reading and not signed
 * in (the book's placeholder after it was forgotten, Tynn #484) is not listed either: it is no account yet, only the place
 * the next sign-in takes, and would read as a blank row.
 */
export type AccountWindowRow = WindowReading | { readonly unknown: true; readonly window: string };

export interface AccountView {
    readonly id: string;
    readonly provider: string;
    readonly label: string;
    /** The provider-reported email, when known: what its own login shows, so a switch's steps name it. */
    readonly email: string | null;
    readonly plan: string | null;
    readonly active: boolean;
    /** Tynn #1070: whether any reading of THIS account is known. `false`: its usage is unknown (and `windows` is empty). */
    readonly read: boolean;
    /** The windows this account's own readings reported, and only those (Tynn #1070). */
    readonly windows: readonly AccountWindowRow[];
    /** Tynn #1011: a Claude account with a configuration directory of its own (switched with one click, no terminal). */
    readonly ownDirectory?: boolean;
    /** Tynn #1011: what the person chose to sign in with there. */
    readonly method?: AccountMethod;
    /** Tynn #1011: what Claude Code reports for it now (prism-acp `describe` + `compare`); absent = not known now. */
    readonly live?: ClaudeAccountLive;
    /** Tynn #1205: it is paid per use, or (`unknown`) Genie does not know how it is paid and treats it so. Absent: a subscription. */
    readonly perUse?: 'known' | 'unknown';
    /** Tynn #752: on somebody's cloud, and where. It has no usage to read; `test`: how its test turn went. */
    readonly cloud?: string;
    readonly test?: CloudTestState;
    /** Tynn #1452: it works with an API key, and what is known of that key: never the key. Absent until the keychain was asked. */
    readonly key?: AccountKeyState;
    /** Tynn #1084: its usage is being read now, or why the last read failed. Absent: nothing to say. */
    readonly usage?: UsageProbeState;
}

/** Tynn #1084: running agents of a provider still on another account than its active one, until each has moved. */
export interface StillOnAccount {
    readonly accountId: string;
    readonly label: string;
    readonly count: number;
    /** What they wait for that has no time limit (Tynn #1248). */
    readonly after?: MoveAfter;
    /** They follow when they are quiet: Genie went back by itself (Tynn #1428). */
    readonly whenQuiet?: true;
    /** They do nothing now and move with their next work (Tynn #1480). */
    readonly withWork?: true;
    /** What of it holds the move (Tynn #1542); then it is one agent, and this is it. */
    readonly holds?: MoveHold;
    readonly agentId?: string;
    readonly name?: string;
    /** It cannot move to the active account: why, in plain words (Restart then starts it fresh, a new conversation). */
    readonly stays?: string;
}

export interface ProviderAccountsView {
    /** Tynn #1089: the active account ran out while an agent waits on it — the line beside the chip, and its `Switch to`. */
    readonly activeOut?: import('./active-out.js').ActiveOutView;
    readonly provider: string;
    readonly accounts: readonly AccountView[];
    /** Tynn #1084: agents still on another account than the active one; absent or empty = every agent is on it. */
    readonly stillOn?: readonly StillOnAccount[];
    /** Tynn #1182: which settings follow a switch, for a provider that has the choice and more than one place to follow to. */
    readonly follow?: import('./account-settings-follow.js').AccountSettingsFollowView;
}

/** What the host adds to the book (Tynn #1084): each account's usage read, and the agents not yet on the active account. */
export interface AccountsViewExtras {
    readonly usage?: Readonly<Record<string, UsageProbeState>>;
    readonly tests?: Readonly<Record<string, CloudTestState>>;
    readonly keys?: Readonly<Record<string, AccountKeyState>>;
    readonly stillOn?: Readonly<Record<string, readonly StillOnAccount[]>>;
    /** The window each account is refused for now (Tynn #1643), the time it is, and when each account's usage was last asked for. */
    readonly refused?: { readonly now: number; readonly windows: Readonly<Record<string, RefusedWindow | null>>; readonly checkedAt?: Readonly<Record<string, number | null>> };
}

/** What `engine.accounts` answers: every provider's accounts, and the switch offers standing (S8). */
export interface AccountsSnapshot {
    readonly providers: readonly ProviderAccountsView[];
    readonly offers: readonly SwitchOffer[];
    /** The Claude sign-ins running now (Tynn #1011): in the browser, or waiting for a code the CLI asked for. Never a code. */
    readonly signIns?: readonly import('./claude-accounts.js').ClaudeSignInView[] | undefined;
    /** What the host is doing with them now, for every window's buttons (Tynn #1285); absent from an older host. */
    readonly atWork?: readonly import('./at-work.js').AtWork[] | undefined;
    /** The Claude sign-ins that did not finish (Tynn #1160), each with its reason and Retry; absent from an older host. */
    readonly signInFailures?: readonly import('./claude-accounts.js').ClaudeSignInFailure[] | undefined;
    /** Tynn #752: this host can add a Claude account on somebody's cloud. Absent from an older one. */
    readonly clouds?: true;
    /** Tynn #1462: and set up the AWS profile one needs. */
    readonly awsSetUp?: true;
    /** Tynn #1452: it can add one with an API key: it keeps its secrets in the computer's keychain. */
    readonly keys?: true;
}

export interface KnownAccountRecord {
    readonly id: string;
    readonly provider: string;
    readonly label: string;
    readonly identity: { readonly email: string | null; readonly plan: string | null };
    readonly configDir?: string;
    readonly method?: AccountMethod;
    readonly cloud?: CloudPlace;
}

/**
 * WHY AN ACCOUNT CANNOT BE READ IS SAID WITH ITS BADGE (Tynn #1579): both come from the one answer that somebody else is signed in where it
 * was, so a card never has the one without the other, whatever its last read said and if it never had one. Being read stays that. The same
 * for one that is signed out and was signed in before (Tynn #1591): when somebody else's sign-in was gone again, nothing said the way back.
 */
function usageSaid(a: KnownAccountRecord, live: ClaudeAccountLive | undefined, last: UsageProbeState | undefined): UsageProbeState | undefined {
    if (live === undefined || last?.state === 'reading') return last;
    const nobody = live.signedIn === false && a.identity.email !== null && a.cloud === undefined && (last === undefined || (last.state === 'failed' && last.code === USAGE_FAILURE.homeOtherAccount));
    if (live.elsewhere !== true && !nobody) return last;
    const { code, detail } = live.elsewhere === true ? homeOtherAccount(a.provider) : nobodySignedIn(a.provider);
    // When a read said so too: only that is more than a look (signed-in-notice.ts).
    return { state: 'failed', code, reason: detail, ...(last?.state === 'failed' && last.at !== undefined ? { at: last.at } : {}) };
}

export function accountsView(known: readonly KnownAccountRecord[], readings: readonly AccountHeadroom[], active: Readonly<Record<string, string>>, live: Readonly<Record<string, ClaudeAccountLive>> = {}, extras: AccountsViewExtras = {}): ProviderAccountsView[] {
    const providers = [...new Set(known.map((a) => a.provider))].sort();
    const out: ProviderAccountsView[] = [];
    for (const provider of providers) {
        const mine = known.filter((a) => a.provider === provider);
        const readingOf = (id: string) => readings.find((r) => r.provider === provider && r.accountId === id);
        // An account the person added with its own directory (Tynn #1011) is listed from the start: it is waiting for its sign-in.
        const listed = (a: KnownAccountRecord) => a.identity.email !== null || readingOf(a.id) !== undefined || a.configDir !== undefined;
        if (!mine.some(listed)) continue;
        const accounts = mine.filter((a) => listed(a) || active[provider] === a.id).map((a): AccountView => {
            const r = readingOf(a.id);
            const windows: AccountWindowRow[] = [...withRefusal(r?.windows ?? [], extras.refused?.windows[a.id], extras.refused?.now ?? 0, extras.refused?.checkedAt?.[a.id])];
            const own = a.configDir !== undefined ? { ownDirectory: true as const, ...(a.method ? { method: a.method } : {}) } : {};
            // From the plan as it was SAID, never its name: a plan billed by use and one that is not have the same name (Tynn #1236).
            // Nothing is said of one that is signed out, or that nobody has signed in to yet, unless it is known to be paid per use.
            const pays = accountPayment({ live: live[a.id], plan: a.identity.plan ?? r?.room.plan, method: a.method });
            const nobody = live[a.id] ? live[a.id]!.signedIn === false : !listed(a);
            const perUse = pays === 'perUse' ? { perUse: 'known' as const } : pays === 'unknown' && !nobody ? { perUse: 'unknown' as const } : {};
            const usage = usageSaid(a, live[a.id], extras.usage?.[a.id]);
            return { id: a.id, provider, label: a.label, email: a.identity.email, plan: planName(a.identity.plan ?? r?.room.plan), active: active[provider] === a.id, read: r !== undefined, windows, ...own, ...perUse, ...(a.cloud ? { cloud: cloudWhere(a.cloud) } : {}), ...(extras.tests?.[a.id] ? { test: extras.tests[a.id]! } : {}), ...(a.method === 'key' && extras.keys?.[a.id] ? { key: extras.keys[a.id]! } : {}), ...(live[a.id] ? { live: live[a.id]! } : {}), ...(usage ? { usage } : {}) };
        });
        const stillOn = (extras.stillOn?.[provider] ?? []).filter((s) => s.count > 0 && s.accountId !== active[provider]);
        out.push({ provider, accounts: [...accounts.filter((a) => a.active), ...accounts.filter((a) => !a.active)], ...(stillOn.length > 0 ? { stillOn } : {}) });
    }
    return out;
}

/** The words a switch's steps use for an account: its email when known (what the provider's login shows), else its label. */
export function chooseWords(account: Pick<AccountView, 'email' | 'label'>): string {
    return account.email ?? account.label;
}

/**
 * WHAT THE HEADER WARNS ABOUT, ONE PER PROVIDER (Tynn #753): a provider with accounts reads its ACTIVE account's figures only —
 * never the provider's latest reading, which after a sign-in can be the previous account's. A window the active account has not
 * reported, or one past its reset, carries no figure; an active account with none leaves the provider out (unknown). A
 * provider without accounts keeps the feed's reading.
 */
export function headerLimits(limits: Readonly<Record<string, Headroom>>, accounts: AccountsSnapshot | undefined): Readonly<Record<string, Headroom>> {
    const out: Record<string, Headroom> = {};
    const providers = new Set([...Object.keys(limits), ...(accounts?.providers.map((v) => v.provider) ?? [])]);
    for (const provider of providers) {
        const view = accounts?.providers.find((v) => v.provider === provider);
        if (!view) { if (limits[provider]) out[provider] = limits[provider]!; continue; }
        const active = activeAccountOf(view);
        const windows = (active?.windows ?? []).flatMap((w) => ('unknown' in w || w.refreshed ? [] : [{ window: w.window, usedPct: 100 - w.leftPct, leftPct: w.leftPct, resetsAtMs: w.resetsAtMs, over: w.over, ...(w.out ? { out: true as const } : {}) }]));
        if (windows.length === 0) continue;
        const first = windows[0]!;
        out[provider] = { plan: active?.plan ?? null, window: first.window, leftPct: first.leftPct, resetsAtMs: first.resetsAtMs, over: first.over, windows };
    }
    return out;
}

/** The account the chip names: the provider's active one, or its first when the book names none. */
export function activeAccountOf(view: ProviderAccountsView): AccountView | null {
    return view.accounts.find((a) => a.active) ?? view.accounts[0] ?? null;
}
