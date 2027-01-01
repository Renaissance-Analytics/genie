import { COPY_DETAIL_OPTION, type DeckItem } from './deck.js';
import { trustDeckItem } from './gen-ca.js';
import { hostsApprovalDeckItem } from './hosts-approval.js';

/**
 * OPEN <NAME> IN YOUR BROWSER (Tynn #743). Making a site reachable from the person's normal browser used to be two Genie
 * rows for one goal — "Trust Genie's certificate…" and (since #753) "Genie needs administrator permission to add … to
 * your hosts file…" — each its own OS prompt, neither saying "open your site", the why never drawn, and nothing opened
 * the site once it was approved. A client on an onboarding call (2026-11-16) needed nine steps and the owner's
 * help to get there.
 *
 * Now it is ONE row, in the person's words: "Open shop.gen in your browser". Its why says in place that the computer
 * asks once, and what for. Open in browser runs everything due in ONE prompt — the Trust carries a due hosts write in
 * the same prompt (HostsSync.joinElevation) — and then the site opens in the person's normal browser (deck-answer.ts).
 *
 * The id carries the name the row opens (`genie:open-in-browser:<host>`), so the answer needs nothing but the item.
 * A hosts change that only REMOVES names is not about opening anything: it keeps #753's hosts-file ask.
 */
export const SITE_REACH_DECK_PREFIX = 'genie:open-in-browser:';
export const SITE_REACH_OPEN_OPTION = 'open';
export const SITE_REACH_LATER_OPTION = 'later';

export interface HostsAsk {
    readonly added: readonly string[];
    readonly removed: readonly string[];
    readonly manualBlock: string;
    readonly at: number;
}

export interface ReachInput {
    /** As gen-ca.ts trustDeckItem reads it: the row is due when the store said untrusted, a site exists and no Not now. */
    readonly trust: { trusted: boolean | null; sites: number; host: string | null; deferredFor: string | null; thumbprint: string; at: number };
    /** The hosts write waiting for the person (HostsSync.ask), or null. */
    readonly hosts: HostsAsk | null;
}

const and = (names: readonly string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);

/** The URL a reach row opens, from its id; null for any other item. */
export function siteReachUrl(itemId: string): string | null {
    if (!itemId.startsWith(SITE_REACH_DECK_PREFIX)) return null;
    const host = itemId.slice(SITE_REACH_DECK_PREFIX.length);
    return /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : null;
}

/** Genie's asks about reaching sites from the normal browser: one row, the removal-only hosts ask, or none. */
export function reachDeckItems(input: ReachInput): DeckItem[] {
    const trustDue = trustDeckItem(input.trust) !== null;
    const hosts = input.hosts;
    const adding = hosts !== null && hosts.added.length > 0;
    if (!trustDue && !adding) return hosts ? [hostsApprovalDeckItem(hosts)] : [];
    const names = adding ? hosts.added : [input.trust.host ?? '<name>.gen'];
    const what = [adding ? `adds ${and(names)} to your hosts file` : null, trustDue ? 'trusts its own certificate' : null].filter((w) => w !== null).join(' and ');
    return [{
        id: `${SITE_REACH_DECK_PREFIX}${names[0]}`,
        source: 'genie',
        notice: 'action',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: `Open ${and(names)} in your browser`,
        blocking: false,
        priority: 'normal',
        at: hosts?.at ?? input.trust.at,
        answer: {
            kind: 'inline',
            options: [
                { id: SITE_REACH_OPEN_OPTION, label: 'Open in browser', tone: 'ok' },
                { id: SITE_REACH_LATER_OPTION, label: 'Not now', tone: 'neutral' },
                ...(hosts ? [{ id: COPY_DETAIL_OPTION, label: 'Copy the block', tone: 'neutral' as const }] : []),
            ],
        },
        forwardedFrom: null,
        why: `Your computer asks once for administrator permission: Genie ${what}. Until then the site works in Genie’s browser.`,
        ...(hosts ? { detail: hosts.manualBlock, detailAs: 'output' as const } : {}),
    }];
}

/**
 * WHETHER A SITE OPENS IN THE PERSON'S NORMAL BROWSER (Tynn #1103). Read from the front door as the host reports it: the
 * trust store's own answer about Genie's certificate, and the `.gen` names the hosts file really carried when Genie last
 * read or wrote it. Unknown is never reachable: a store that has not answered, or a hosts file not read yet, is a setup.
 */
export type SiteReach =
    | { readonly kind: 'browser'; readonly words: string; readonly why: string }
    | { readonly kind: 'setup'; readonly words: string; readonly why: string }
    | { readonly kind: 'off'; readonly words: string; readonly why: string };

/** The front door as far as reach is concerned: running with its trust and hosts facts, or off with its reason. */
export type ReachDoor =
    | { readonly running: true; readonly trusted: boolean | null; readonly resolves?: readonly string[] | null | undefined }
    | { readonly running: false; readonly reason: string };

export const REACH_WORDS = { browser: 'In your browser', setup: 'Genie’s browser only — set up', off: 'Genie’s browser only' } as const;

export function siteReach(door: ReachDoor, host: string): SiteReach {
    if (!door.running) return { kind: 'off', words: REACH_WORDS.off, why: door.reason };
    const name = host.toLowerCase();
    const certificate = door.trusted !== true;
    const hosts = !(door.resolves ?? null)?.includes(name);
    if (!certificate && !hosts) return { kind: 'browser', words: REACH_WORDS.browser, why: `https://${name} opens in your normal browser.` };
    const what = [hosts ? `adds ${name} to your hosts file` : null, certificate ? 'trusts its own certificate' : null].filter((w) => w !== null).join(' and ');
    return { kind: 'setup', words: REACH_WORDS.setup, why: `Open in your browser asks your computer once for administrator permission: Genie ${what}.` };
}

/**
 * The page to open in the person's own browser (Tynn #1763): `page`, the address they are on, where it is a page of the site
 * at `site` (`https://<name>.gen`, as the host answered it); else the site itself. The host's answer decides which site is
 * opened: an address of any other place, or one that carries a login, never is.
 */
export function pageOnSite(site: string, page: unknown): string {
    if (typeof page !== 'string') return site;
    try {
        const at = new URL(page);
        return at.origin === new URL(site).origin && at.username === '' && at.password === '' ? at.href : site;
    } catch { return site; }
}

/** A Genie site's name, or null: what "Open in your browser" may be asked for from a bar (a `.gen` host, nothing else). */
export function genSiteName(host: unknown): string | null {
    if (typeof host !== 'string') return null;
    const name = host.trim().toLowerCase();
    return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.gen$/.test(name) ? name : null;
}
