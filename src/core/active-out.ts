import { apartOf, noneWords, type AccountPayment } from './account-payment.js';
import type { Headroom } from './headroom.js';
import { timedText, type TimedText, type TimeInText } from './timed-text.js';

/**
 * WHEN THE ACTIVE ACCOUNT RUNS OUT (Tynn #1089; the owner, 2026-11-27: his coordinator sat held on a spent week while other
 * accounts had room). The person sets the rule — a framework, not a policy:
 * - `ask` (the default): where the held agent is, and on the Accounts chip, "<active> is out until <reset> · <other> has
 *   room." with one click, "Switch to <other>" — the normal switch;
 * - `switch`: Genie switches the active account through that same normal switch, once per reset, and says so once it has; a
 *   switch that is refused is said with its reason, never as a switch (Tynn #1160).
 * An account Claude Code says is signed out is never switched to nor offered (Tynn #1160): Genie opens no sign-in by itself.
 * Nor is one paid per use, or that may be (Tynn #1205), whatever the setting: spending is only ever the person's own choice.
 * With no other account with room it says so plainly, with the reset; what the person sends waits and goes then.
 *
 * WHETHER AN ACCOUNT HAS ROOM IS ONE FUNCTION (`accountRoom`). Today it is fed the account's own last reading (the headroom
 * board); a turn-free read (Tynn #1091, prism-acp `readRateLimits`) can feed it later without changing anything that decides.
 */

export const ACTIVE_OUT_SETTING = 'when_active_account_out';
export type ActiveOutChoice = 'ask' | 'switch';

export type AccountRoom =
    | { readonly state: 'room'; readonly leftPct: number }
    | { readonly state: 'spent'; readonly resetsAtMs: number | null }
    | { readonly state: 'unknown' };

/**
 * An account's room, from its own reading: its TIGHTEST window decides (98 % of the 5 h left is nothing with the week spent).
 * No reading, or a spent window already past its reset, is `unknown`: never guessed as room.
 */
export function accountRoom(reading: Headroom | null | undefined, nowMs: number, refusedUntil: number | null = null): AccountRoom {
    // THE PROVIDER'S OWN REFUSAL (the limit gate: a rejected window, until its reset) decides first: a login it refuses is
    // spent, whatever its last reading said (a read of its usage can lag the refusal).
    if (refusedUntil !== null && refusedUntil > nowMs) return { state: 'spent', resetsAtMs: refusedUntil };
    if (!reading) return { state: 'unknown' };
    const windows = reading.windows.length > 0 ? reading.windows : [{ window: reading.window, leftPct: reading.leftPct, resetsAtMs: reading.resetsAtMs, over: reading.over, usedPct: 100 - reading.leftPct }];
    const spent = windows.filter((w) => w.leftPct <= 0 || w.over);
    if (spent.length > 0) {
        const live = spent.filter((w) => w.resetsAtMs > nowMs);
        if (live.length === 0) return { state: 'unknown' };
        return { state: 'spent', resetsAtMs: Math.max(...live.map((w) => w.resetsAtMs)) };
    }
    return { state: 'room', leftPct: Math.min(...windows.map((w) => w.leftPct)) };
}

/** An account the rule may choose. `signedIn` false: known to be signed out; `null` or absent: not known, so the switch asks. */
export interface ActiveOutAccount { readonly id: string; readonly provider: string; readonly label: string; readonly signedIn?: boolean | null; /** Absent is not known: as if paid per use (Tynn #1205). */ readonly payment?: AccountPayment; /** Nobody has ever signed in to it: no account yet, only the place for one. */ readonly nobody?: true }

interface Named { readonly id: string; readonly label: string }

export type ActiveOut =
    | { readonly kind: 'fine' }
    | { readonly kind: 'ask' | 'switch'; readonly active: Named; readonly resetsAtMs: number | null; readonly other: Named & { readonly leftPct: number } }
    /** The automatic switch was refused, with why (Tynn #1160). */
    | { readonly kind: 'failed'; readonly active: Named; readonly resetsAtMs: number | null; readonly other: Named & { readonly leftPct: number }; readonly reason: string }
    /** `signedOut`: an account that has room, but nobody is signed in to it. `perUse`: there is one paid per use, or (`unknown`) that may be, so only subscriptions are spoken of. */
    | { readonly kind: 'no-room'; readonly active: Named; readonly resetsAtMs: number | null; readonly signedOut?: Named; readonly perUse?: 'known' | 'unknown'; /** Another account whose limit is known to reset sooner. */ readonly first?: Named & { readonly resetsAtMs: number } };

/** Resets closer together than this are one and the same. */
const SOONER_MS = 5 * 60_000;
/** How long there is to read that Genie switched, once nobody is held any more (as for the way back, core/switch-back.ts). */
export const SWITCHED_SAID_MS = 10 * 60_000;

export interface ActiveOutInput {
    readonly provider: string;
    readonly activeId: string;
    readonly known: readonly ActiveOutAccount[];
    readonly choice: ActiveOutChoice;
    readonly room: (accountId: string) => AccountRoom;
    /** The account Genie would go back to, which has room again (Tynn #1428): taken before one with more. */
    readonly prefer?: string | null;
}

/** What the setting does now: nothing while the active account has room; else the other account with the MOST room that is not signed out. */
export function whenActiveOut(input: ActiveOutInput): ActiveOut {
    const activeRoom = input.room(input.activeId);
    if (activeRoom.state !== 'spent') return { kind: 'fine' };
    const mine = input.known.filter((a) => a.provider === input.provider);
    const activeRecord = mine.find((a) => a.id === input.activeId);
    const active = { id: input.activeId, label: activeRecord?.label ?? input.activeId };
    let best: (Named & { leftPct: number }) | null = null;
    let signedOut: (Named & { leftPct: number }) | null = null;
    const apart: Array<'known' | 'unknown'> = [];
    let first: (Named & { resetsAtMs: number }) | null = null;
    for (const a of mine) {
        if (a.id === input.activeId) continue;
        const r = input.room(a.id);
        if (a.payment !== 'subscription') { if (a.signedIn !== false && !(a.nobody === true && r.state === 'unknown') && r.state !== 'spent') apart.push(a.payment === 'perUse' ? 'known' : 'unknown'); continue; }
        if (r.state === 'spent' && r.resetsAtMs !== null && a.signedIn !== false && r.resetsAtMs < Math.min(first?.resetsAtMs ?? Infinity, (activeRoom.resetsAtMs ?? Infinity) - SOONER_MS + 1)) first = { id: a.id, label: a.label, resetsAtMs: r.resetsAtMs };
        if (r.state !== 'room' || r.leftPct <= 0) continue;
        const it = { id: a.id, label: a.label, leftPct: r.leftPct };
        if (a.signedIn === false) { if (signedOut === null || it.leftPct > signedOut.leftPct) signedOut = it; }
        else if (best === null || (best.id !== input.prefer && (it.id === input.prefer || it.leftPct > best.leftPct))) best = it;
    }
    const perUse = apartOf(apart);
    if (best === null) return { kind: 'no-room', active, resetsAtMs: activeRoom.resetsAtMs, ...(signedOut ? { signedOut: { id: signedOut.id, label: signedOut.label } } : {}), ...(perUse ? { perUse } : {}), ...(first ? { first } : {}) };
    return { kind: input.choice, active, resetsAtMs: activeRoom.resetsAtMs, other: best };
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex' };

/** The line, the reset said plainly. `''` when nothing is out. */
export function activeOutWords(out: ActiveOut, provider = 'claude'): string { return activeOutText(out, provider).text; }

function activeOutText(out: ActiveOut, provider: string): TimedText {
    if (out.kind === 'fine') return timedText();
    const isOut = timedText(`${out.active.label} is out until `, out.resetsAtMs === null ? 'its reset' : { at: out.resetsAtMs });
    const name = PROVIDER_NAMES[provider] ?? provider;
    if (out.kind === 'no-room') {
        const who = out.signedOut ? (out.perUse ? `other signed-in ${name} ${noneWords(out.perUse)}` : `signed-in ${name} account`) : out.perUse ? `other ${name} ${noneWords(out.perUse)}` : `${name} account`;
        return timedText(`No ${who} has room: `, isOut, `.${out.signedOut ? ` ${out.signedOut.label} has room but is not signed in.` : ''} What you send waits and goes then.`,
            ...(out.first ? [` ${out.first.label}’s limit resets first, `, { at: out.first.resetsAtMs }, '.'] : []));
    }
    if (out.kind === 'failed') return timedText(isOut, `. Genie could not switch to ${out.other.label}: ${out.reason}`);
    if (out.kind === 'ask') return timedText(isOut, ` · ${out.other.label} has room.`);
    return timedText(isOut, `, so Genie switched to ${out.other.label}, which has room (your setting: When the active account runs out).`);
}

/** What the chat line and the Accounts chip are given: the words, and the account `Switch to` names (Ask me, or a switch that failed). */
export interface ActiveOutView {
    readonly words: string;
    /** The times in `words`, which the window words for its reader (core/timed-text.ts, Tynn #1735). Absent = none, or an older host. */
    readonly times?: readonly TimeInText[];
    /** Where in `words` the reason begins that another program gave. Absent = all Genie's own words. */
    readonly foreignFrom?: number;
    readonly switchTo?: { readonly id: string; readonly label: string };
    /** `switchTo` is the way back to the account that was left (Tynn #1428, core/switch-back.ts). */
    readonly back?: true;
    /** Going back was tried and refused: a warning, since the person may have to act. */
    readonly failed?: true;
    /** Gone back, and agents still to follow: they can be moved now. */
    readonly moveNow?: true;
    /** Only news: switched, gone back, or what the way back waits for. Never with `switchTo`. */
    readonly calm?: true;
}

export function activeOutView(out: ActiveOut, provider = 'claude'): ActiveOutView | null {
    if (out.kind === 'fine') return null;
    const said = activeOutText(out, provider);
    return { words: said.text, times: said.times, ...(out.kind === 'failed' ? { foreignFrom: said.text.length - out.reason.length } : {}), ...(out.kind === 'ask' || out.kind === 'failed' ? { switchTo: { id: out.other.id, label: out.other.label } } : out.kind === 'switch' ? { calm: true as const } : {}) };
}

export interface ActiveOutPorts {
    readonly providers: () => readonly string[];
    readonly known: () => ActiveOutInput['known'];
    readonly activeId: (provider: string) => string;
    readonly room: (accountId: string) => AccountRoom;
    readonly choice: () => ActiveOutChoice;
    readonly prefer?: (provider: string) => string | null;
    /** Whether any agent is held on the limit on this provider's ACTIVE account: a spent account nobody waits on is left alone. */
    readonly heldOnActive: (provider: string) => boolean;
    /** The normal switch, done for the person only under `switch`; it never opens a sign-in: a signed-out account is refused. */
    readonly switchTo: (accountId: string) => Promise<{ ok: boolean; reason?: string }>;
    /** What the held agents and the Accounts chip show now; `null` = nothing. */
    readonly tell: (provider: string, out: ActiveOut | null) => void;
    /**
     * Read these accounts' usage again (Tynn #807), under the usage probes' own 15-min rules. Asked before "no account has
     * room" can stand: room comes from each account's LAST reading, and a reading can be days old (a window since reset, an
     * account never read). The fresh reading arrives like any other, and `check()` decides again.
     */
    readonly readUsage: (provider: string, accountIds: readonly string[]) => void;
    readonly now?: () => number;
}

/**
 * The setting, acted on. `check()` after a reading or a hold changes. Under `switch` the switch is made ONCE per active
 * account and reset, and said only once it HAS happened (Tynn #1160). One that is refused is said with its reason and that
 * account is not tried again in that reset, unless it is read signed in since; another account may be. Under `ask` it is only said.
 */
export class ActiveOutService {
    readonly #ports: ActiveOutPorts;
    /** Active account and reset already switched away from: back on it is the person's own choice, so they are asked. */
    readonly #switched = new Set<string>();
    /** The accounts that refused, per active account and reset: why, and whether it read as signed in then. */
    readonly #refused = new Map<string, { readonly reason: string; signedIn: boolean | null }>();
    /** Providers whose switch is being made now: nothing is said, and no second one made, until it has an answer. */
    readonly #switching = new Set<string>();
    readonly #told = new Map<string, string>();
    /** The last switch that was made, per provider. */
    readonly #made = new Map<string, { readonly out: Extract<ActiveOut, { readonly kind: 'ask' | 'switch' }>; readonly until: number }>();

    constructor(ports: ActiveOutPorts) { this.#ports = ports; }

    /** That Genie switched, for the Accounts panel: for a while, as long as the account it took is the active one (Tynn #1643). */
    switched(provider: string): ActiveOutView | null {
        const made = this.#made.get(provider);
        return made && made.until > this.#now() && this.#ports.activeId(provider) === made.out.other.id ? activeOutView(made.out, provider) : null;
    }

    #now(): number { return (this.#ports.now ?? Date.now)(); }

    async check(): Promise<void> {
        for (const provider of this.#ports.providers()) {
            if (this.#switching.has(provider)) continue;
            const out = this.#ports.heldOnActive(provider)
                ? whenActiveOut({ provider, activeId: this.#ports.activeId(provider), known: this.#ports.known(), choice: this.#ports.choice(), room: this.#ports.room, prefer: this.#ports.prefer?.(provider) ?? null })
                : { kind: 'fine' as const };
            // One that refused while it still read as signed in, and reads signed out since, may be tried once it is signed in again.
            for (const a of this.#ports.known()) if (a.signedIn === false) for (const [key, was] of this.#refused) if (key.endsWith(`\u0000${a.id}`)) was.signedIn = false;
            if (out.kind === 'switch') {
                await this.#switch(provider, out);
                continue;
            }
            if (out.kind === 'no-room') {
                // NO ROOM ON STALE READINGS (Tynn #807: said, and nothing switched, until the Accounts panel read the
                // accounts again). Every other account of the provider is read again; the probes keep it to once in 15 min.
                const others = this.#ports.known().filter((a) => a.provider === provider && a.id !== out.active.id).map((a) => a.id);
                if (others.length > 0) this.#ports.readUsage(provider, others);
            }
            this.#say(provider, out.kind === 'fine' ? null : out);
        }
    }

    async #switch(provider: string, out: Extract<ActiveOut, { readonly kind: 'ask' | 'switch' }>): Promise<void> {
        const spent = `${provider}\u0000${out.active.id}\u0000${out.resetsAtMs ?? ''}`;
        if (this.#switched.has(spent)) { this.#say(provider, { ...out, kind: 'ask' }); return; }
        const key = `${spent}\u0000${out.other.id}`;
        const signedIn = this.#ports.known().find((a) => a.id === out.other.id)?.signedIn ?? null;
        const before = this.#refused.get(key);
        if (before && !(signedIn === true && before.signedIn !== true)) { this.#say(provider, { ...out, kind: 'failed', reason: before.reason }); return; }
        this.#switching.add(provider);
        let result: { ok: boolean; reason?: string };
        try { result = await this.#ports.switchTo(out.other.id); } finally { this.#switching.delete(provider); }
        if (result.ok) { this.#switched.add(spent); this.#made.set(provider, { out, until: this.#now() + SWITCHED_SAID_MS }); this.#say(provider, out); return; }
        const reason = result.reason ?? 'it was refused.';
        this.#refused.set(key, { reason, signedIn });
        this.#say(provider, { ...out, kind: 'failed', reason });
    }

    #say(provider: string, out: ActiveOut | null): void {
        // WHAT IS SAID, not the figures under it: another account's share moves with every reading, and each change would
        // say the line again in every held agent's stream.
        const key = out === null || out.kind === 'fine' ? '' : `${out.kind}|${out.active.id}|${'other' in out ? out.other.id : out.signedOut?.id ?? ''}|${out.resetsAtMs ?? ''}|${out.kind === 'failed' ? out.reason : out.kind === 'no-room' ? `${out.perUse ?? ''}|${out.first?.id ?? ''}|${out.first?.resetsAtMs ?? ''}` : ''}`;
        if ((this.#told.get(provider) ?? '') === key) return;
        this.#told.set(provider, key);
        this.#ports.tell(provider, out);
    }
}

/** How its line goes into an agent's stream: Genie's own words are never cut, and its times go with it. */
export const asNotice = (view: ActiveOutView): { readonly whole: true; readonly times?: readonly TimeInText[]; readonly foreignFrom?: number } =>
    ({ whole: true, ...(view.times ? { times: view.times } : {}), ...(view.foreignFrom === undefined ? {} : { foreignFrom: view.foreignFrom }) });
