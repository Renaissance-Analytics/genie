import { fullDateTime } from './clock-words.js';
import { planName } from './plan-name.js';
import { providerLogin } from './provider-login.js';
import type { SaveNote } from './save-note.js';
import { readTimed, timedText, type TimedText } from './timed-text.js';
import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';

/**
 * PROVIDER HEADROOM (the board's rail: `Claude Max · 38% of 5h window · resets 16:00`). prism-acp attaches the
 * provider's rate-limit detail to a `notice` under `_meta["particle.academy/rate_limit"]`, in the provider's own
 * shape: Claude's `windows` (keyed `five_hour`, `seven_day`; `utilization` a fraction that can pass 1 in overage)
 * with the binding `rateLimitType`; codex's `primary` / `secondary` (`usedPercent`, `windowDurationMins`) and
 * `planType`. Read here into one shape: the binding window, the share LEFT, when it resets, and whether the window
 * is already spent past its allowance — said as such, never clamped into a number the provider did not send.
 */
export interface Headroom {
    /** The plan, when the provider named it (codex's `planType`); `null` otherwise — never guessed. */
    readonly plan: string | null;
    /** `5h`, `7d` — the binding window. */
    readonly window: string;
    readonly leftPct: number;
    readonly resetsAtMs: number;
    readonly over: boolean;
    /**
     * EVERY window the reading carried (genie#1268), the binding one included, in the provider's order: Claude's
     * `windows` (`five_hour`, `seven_day`, model windows such as `seven_day_opus`), codex's `primary` and `secondary`.
     */
    readonly windows: readonly LimitWindow[];
}

/**
 * One reported window. Neither provider reports an absolute limit — Claude a utilization fraction, codex a percent — so
 * this is the share USED as reported (it passes 100 in overage) and the share LEFT; never a count made up from them.
 */
export interface LimitWindow {
    /** `5h`, `7d`, `7d opus`. */
    readonly window: string;
    readonly usedPct: number;
    readonly leftPct: number;
    readonly resetsAtMs: number;
    readonly over: boolean;
    /** The provider refuses this account for it now (`withRefusal`). */
    readonly out?: true;
}

/**
 * WHICH ACCOUNT, AND WHICH RUN, A READING CAME FROM (Tynn #478): stamped when the agent LAUNCHES, so a reading that
 * arrives after the agent was moved to another account still belongs to the account it was read on.
 */
export interface ReadingStamp {
    readonly accountId: string;
    readonly runId: string;
    /** The first reading after the account may have changed (a sign-in, or another active account): it keeps no earlier window. */
    readonly fresh?: boolean;
    /**
     * The run is in a directory of its OWN account's (Tynn #1011), not the active one's: the reading is that account's for
     * certain, and is never re-credited to whichever account is active when a read of who is signed in ends (#753).
     */
    readonly pinned?: boolean;
}

/** A window as it reads at a moment: a window past its reset time is `Refreshed`, and carries no figure at all. */
export type WindowReading =
    | { readonly refreshed: true; readonly window: string }
    | { readonly refreshed: false; readonly window: string; readonly leftPct: number; readonly over: boolean; readonly resetsAtMs: number; readonly out?: true; readonly checked?: CheckedSince };

/** Room its provider reported for a window AFTER it refused the account for it: a limit is sometimes reset early (Tynn #1643). `at`: when it was asked. */
export interface CheckedSince { readonly leftPct: number; readonly at: number }

/** A window whose reset time has come reads Refreshed: its last figure is not the account's figure any more. */
export function readLimitWindow(w: LimitWindow, nowMs: number): WindowReading {
    if (w.resetsAtMs <= nowMs) return { refreshed: true, window: w.window };
    return { refreshed: false, window: w.window, leftPct: w.leftPct, over: w.over, resetsAtMs: w.resetsAtMs };
}

/** The window a provider refuses an account for, by the provider's own name for it (core/rate-limit-gate.ts), and until when. */
export interface RefusedWindow { readonly window: string; readonly resetsAtMs: number; /** When it was last refused. */ readonly at?: number }

/**
 * AN ACCOUNT'S WINDOWS WITH THE ONE IT IS REFUSED FOR (Tynn #1643). A refusal counts until its reset, whatever share the last reading named:
 * the pill was red round "35% used" and the panel showed that window in green, while every agent waited for it. So it is `out` in every
 * place, with nothing left, until the reset the refusal names. One no reading named (Claude Code names it itself) is put beside the others.
 * A share read after the refusal, with room in it, is kept beside that (`checked`): the agents wait, and the person may let them go. `checkedAt`: when
 * the account's usage was last asked for; one from before the refusal says nothing.
 */
export function withRefusal(windows: readonly WindowReading[], refused: RefusedWindow | null | undefined, nowMs: number, checkedAt: number | null = null): readonly WindowReading[] {
    if (!refused || refused.resetsAtMs <= nowMs) return windows;
    const label = claudeLabel(refused.window), named = label !== refused.window;
    // By its name; by its reset only where the name says no length, as two windows may start again at the same time.
    const at = windows.findIndex((w) => w.window === label), same = at >= 0 || /^[0-9]+[hdw]( |$)/.test(label) ? at : windows.findIndex((w) => !w.refreshed && Math.abs(w.resetsAtMs - refused.resetsAtMs) < 60_000);
    // Codex's own names (`primary`) say no length: without a reading of that reset there is no window to name.
    if (same < 0 && !named) return windows;
    const read = windows[same], since = checkedAt !== null && refused.at !== undefined && checkedAt > refused.at;
    const checked = since && read?.refreshed === false && !read.over && read.leftPct > 0 ? { checked: { leftPct: read.leftPct, at: checkedAt } } : {};
    const out: WindowReading = { refreshed: false, window: read?.window ?? label, leftPct: 0, over: false, resetsAtMs: refused.resetsAtMs, out: true, ...checked };
    return same < 0 ? [...windows, out] : windows.map((w, i) => (i === same ? out : w));
}

export const RATE_LIMIT_META = 'particle.academy/rate_limit';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, twelve: 12, twenty_four: 24 };

/** `five_hour` → `5h`; a model window `seven_day_opus` → `7d opus`; anything else, its words. */
function claudeLabel(key: string): string {
    const m = /^([a-z_]+?|\d+)_(hour|day|week)s?(?:_([a-z0-9_]+))?$/.exec(key);
    if (!m) return key.replace(/_/g, ' ');
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : WORDS[m[1]!];
    if (n === undefined) return key.replace(/_/g, ' ');
    const label = `${n}${m[2] === 'hour' ? 'h' : m[2] === 'day' ? 'd' : 'w'}`;
    return m[3] ? `${label} ${m[3].replace(/_/g, ' ')}` : label;
}

function minutesLabel(mins: number): string {
    return mins % 1440 === 0 ? `${mins / 1440}d` : mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`;
}

function limitWindow(used: number, window: string, resetsAtMs: number, overage: boolean): LimitWindow {
    return { window, usedPct: Math.round(used), leftPct: Math.max(0, Math.round(100 - used)), resetsAtMs, over: overage || used > 100 };
}

function from(binding: LimitWindow, plan: string | null, windows: readonly LimitWindow[]): Headroom {
    return { plan, window: binding.window, leftPct: binding.leftPct, resetsAtMs: binding.resetsAtMs, over: binding.over, windows };
}

/** The headroom in a rate-limit `_meta` value, or `null` when it is neither shape. */
export function headroomFromMeta(value: unknown): Headroom | null {
    if (!isRecord(value)) return null;
    const windows = value['windows'];
    if (isRecord(windows)) {
        const type = typeof value['rateLimitType'] === 'string' ? (value['rateLimitType'] as string) : null;
        const key = type !== null && isRecord(windows[type]) ? type : Object.keys(windows).find((k) => isRecord(windows[k]));
        if (key === undefined) return null;
        const overage = value['isUsingOverage'] === true;
        const read = (k: string): LimitWindow | null => {
            const w = windows[k];
            if (!isRecord(w)) return null;
            const u = num(w['utilization']);
            const reset = num(w['resetsAtMs']) ?? (k === key ? num(value['resetsAtMs']) : null);
            // Overage is the binding window's state; another window is over only when its own figure says so.
            return u === null || reset === null ? null : limitWindow(u * 100, claudeLabel(k), reset, k === key && overage);
        };
        const binding = read(key);
        if (binding === null) return null;
        return from(binding, null, Object.keys(windows).map(read).filter((w): w is LimitWindow => w !== null));
    }
    const read = (w: unknown): LimitWindow | null => {
        if (!isRecord(w)) return null;
        const used = num(w['usedPercent']);
        const mins = num(w['windowDurationMins']);
        const reset = num(w['resetsAtMs']);
        return used === null || mins === null || reset === null ? null : limitWindow(used, minutesLabel(mins), reset, false);
    };
    const binding = read(isRecord(value['primary']) ? value['primary'] : value['secondary']);
    if (binding === null) return null;
    const all = [read(value['primary']), read(value['secondary'])].filter((w): w is LimitWindow => w !== null);
    return from(binding, typeof value['planType'] === 'string' ? (value['planType'] as string) : null, all);
}

/** The latest reading in the ledger, or `null` — no reading, no row. */
export function headroomOf(rows: readonly TimedEvent[]): Headroom | null {
    for (let i = rows.length - 1; i >= 0; i--) {
        const e: StreamEvent = rows[i]!.event;
        if (e.kind === 'notice' && e.headroom) return e.headroom;
    }
    return null;
}

/** Story389: a stale window cannot warn about a limit that has already reset. No reading means no notice. `how`: core/save-note.ts. */
export function rateLimitNotice(headroom: Headroom | null, nowMs: number, how: SaveNote = { nobody: false }): TimedText | null {
    if (how === null || !headroom || !Number.isFinite(nowMs)) return null;
    let left = Infinity;
    for (const window of headroom.windows) {
        if (!Number.isFinite(window.leftPct) || !Number.isFinite(window.resetsAtMs) || window.resetsAtMs <= nowMs) continue;
        left = Math.min(left, window.over ? 0 : Math.max(0, window.leftPct));
    }
    if (left > 10) return null;
    const first = how.nobody && how.firstResetAtMs !== null ? [': the first limit resets ', { at: how.firstResetAtMs }] : [];
    return timedText(`You have ${Math.floor(left)}% until you hit your rate limit${how.nobody ? ', and no other account can take over' : ''}`, ...first, '. Reduce the size of your work per turn to minimize loss');
}

/** The same as the agent is told it. */
export const rateLimitWarning = (...of: Parameters<typeof rateLimitNotice>): string | null => rateLimitNotice(...of)?.text ?? null;


/**
 * `Pro · 60% of 5h window left · resets 6:30 PM`; spent past the allowance: `over the 5h window · resets 4:00 PM`. With the
 * account the reading is (Tynn #1084): `Max · 67% of 7d window left on wish+ai@ · resets Tue, Jan 5, 6:30 PM`, the day where it is not today.
 */
export function headroomLine(h: Headroom, account: string | null = null, nowMs: number = Date.now()): string {
    const { text, times } = headroomTimed(h, account);
    return readTimed(text, times, nowMs);
}

/** The same, for a window to word its time. */
export function headroomTimed(h: Headroom, account: string | null = null): TimedText {
    const share = h.over ? `over the ${h.window} window` : `${h.leftPct}% of ${h.window} window left`;
    const plan = planName(h.plan);
    return timedText(`${plan ? `${plan} · ` : ''}${share}${account ? ` on ${account}` : ''} · resets `, { at: h.resetsAtMs });
}

/** The hover on that line: the full date and time the window resets. */
export function headroomTitle(h: Headroom): string {
    return `Resets ${fullDateTime(h.resetsAtMs)}`;
}

/** The provider's name as ProviderLogo names it (the login table's `Claude Code`, `Codex`), else its id. */
function providerWord(provider: string): string {
    return providerLogin(provider)?.name ?? provider;
}

/** The share of a window USED (Tynn #1070 review): what the provider's own usage page says ("This week 95% used"). */
export function usedPct(w: { readonly leftPct: number }): number {
    return 100 - w.leftPct;
}

/**
 * A window's figure in words, ONE meaning everywhere and the provider's own (Tynn #1070 review: a bare "95%" read one way
 * beside a "0%" read the other, and Claude's page says "95% used"): the share USED, said so, `95% used`; a window spent past
 * its allowance is `over`, and one the provider refuses the account for is `out`. Every bar beside it fills by that share, and turns warning, then danger, as it fills.
 */
export function usedWords(w: { readonly leftPct: number; readonly over: boolean; readonly out?: true }): string {
    return w.out ? 'out' : w.over ? 'over' : `${usedPct(w)}% used`;
}

/** The same for a screen reader and a tooltip, before the window's name: `out`, `over the limit`, `95% used`. */
export function usedSaid(w: { readonly leftPct: number; readonly over: boolean; readonly out?: true }): string {
    return w.over && !w.out ? 'over the limit' : usedWords(w);
}

/** How near its limit a window is, the nearest lowest: one the account is refused for, then one over it, then by what is left. */
export function nearness(w: { readonly leftPct: number; readonly over: boolean; readonly out?: true }): number {
    return w.out ? -2 : w.over ? -1 : w.leftPct;
}

/** `7d` → `this week`; `5h` → `in the 5-hour window`; anything else → `in the 7d opus window`. */
export function windowWords(window: string): string {
    if (window === '7d' || window === '1w') return 'this week';
    const hours = /^(\d+)h$/.exec(window);
    return hours ? `in the ${hours[1]}-hour window` : `in the ${window} window`;
}

/** The sidebar's dot (genie#1268). */
export interface RateLimitAlert {
    readonly level: 'warning' | 'danger';
    /** For a screen reader and the hover: each low window, e.g. `Claude: 92% used this week` (the share used, Tynn #1070). */
    readonly label: string;
}

/** "Once a rate limit hits 30%" — 30% LEFT — the dot shows; "turns red at 10%". */
export const LIMIT_WARNING_LEFT_PCT = 30;
/** Nearly used: red, offered to switch away from (switch-offer.ts), and not gone back to (switch-back.ts). */
export const LIMIT_DANGER_LEFT_PCT = 10;

/**
 * The dot across every provider's every reported window: the warning at 30% or less left, the danger at 10% or less or
 * spent; `null` once every window is above 30% left.
 */
export function rateLimitAlert(limits: Readonly<Record<string, Headroom>>, nowMs?: number): RateLimitAlert | null {
    let danger = false;
    const low: string[] = [];
    for (const provider of Object.keys(limits).sort()) {
        for (const w of limits[provider]!.windows) {
            // A window past its reset is Refreshed (Tynn #478): its last figure warns about nothing.
            if (nowMs !== undefined && readLimitWindow(w, nowMs).refreshed) continue;
            if (!w.over && w.leftPct > LIMIT_WARNING_LEFT_PCT) continue;
            if (w.over || w.leftPct <= LIMIT_DANGER_LEFT_PCT) danger = true;
            low.push(`${providerWord(provider)}: ${usedSaid(w)} ${windowWords(w.window)}`);
        }
    }
    return low.length === 0 ? null : { level: danger ? 'danger' : 'warning', label: low.join('; ') };
}

/** A window's tone, by the sidebar dot's rule: the warning at 30% or less left, the danger at 10% or less or spent. */
export type LimitLevel = 'ok' | 'warning' | 'danger';

export function limitLevel(w: { readonly leftPct: number; readonly over: boolean }): LimitLevel {
    return w.over || w.leftPct <= LIMIT_DANGER_LEFT_PCT ? 'danger' : w.leftPct <= LIMIT_WARNING_LEFT_PCT ? 'warning' : 'ok';
}

/** The window with the least left — a spent one first; on a tie, the provider's order. What the pill shows. */
export function tightestWindow(h: Headroom, nowMs?: number): LimitWindow {
    const fallback: LimitWindow = { window: h.window, usedPct: 100 - h.leftPct, leftPct: h.leftPct, resetsAtMs: h.resetsAtMs, over: h.over };
    // With a clock, a window past its reset is Refreshed and cannot be the tightest (Tynn #478).
    const live = nowMs === undefined ? h.windows : h.windows.filter((w) => !readLimitWindow(w, nowMs).refreshed);
    return live.reduce((best, w) => (nearness(w) < nearness(best) ? w : best), live[0] ?? h.windows[0] ?? fallback);
}

/** Every window the reading reported is past its reset: the provider reads Refreshed until a new reading arrives. */
export function allRefreshed(h: Headroom, nowMs: number): boolean {
    return h.windows.length > 0 ? h.windows.every((w) => readLimitWindow(w, nowMs).refreshed) : h.resetsAtMs <= nowMs;
}

/** A window the popover lists but the provider did not report. */
export interface UnknownWindow {
    readonly window: string;
    readonly unknown: true;
}

/**
 * The popover's rows: the windows the reading reported, in the provider's order, and no others (Tynn #1070). Accounts are not
 * one shape: one has no 5 h window at all, another a per-model weekly cap; a 5 h row made up for one that has none read as a
 * limit it does not have. A reading with no window list (an older shape) shows its binding window.
 */
export function limitRows(h: Headroom): ReadonlyArray<LimitWindow | UnknownWindow> {
    if (h.windows.length > 0) return h.windows;
    return [{ window: h.window, usedPct: 100 - h.leftPct, leftPct: h.leftPct, resetsAtMs: h.resetsAtMs, over: h.over }];
}

/** `resets in 14m`, `resets in 2h 14m`, `resets in 3d 12h`; under a minute `resets in <1m`; past it `resets now`. */
export function resetsIn(resetsAtMs: number, now: number): string {
    const ms = resetsAtMs - now;
    if (ms <= 0) return 'resets now';
    const mins = Math.floor(ms / 60_000);
    if (mins < 1) return 'resets in <1m';
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    const parts = d > 0 ? [`${d}d`, h > 0 ? `${h}h` : ''] : h > 0 ? [`${h}h`, m > 0 ? `${m}m` : ''] : [`${m}m`];
    return `resets in ${parts.filter(Boolean).join(' ')}`;
}
