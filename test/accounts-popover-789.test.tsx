// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountsView, type KnownAccountRecord } from '../src/core/accounts-view.js';
import type { Headroom } from '../src/core/headroom.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * THE ACCOUNTS POPOVER WHEN A USAGE READ FAILS, AND THE HEADER PILL (Tynn #789; the owner's screenshot, beta.67):
 *  1. the failure was raw text and JSON in one unbreakable line: it ran off the card and gave the popover a sideways scrollbar;
 *  2. it was not human-readable: now plain words and a next step, the raw detail behind "details";
 *  3. the card's 7d row said "Refreshed" with no bar: a failed read now says "Usage unavailable";
 *  4. the pill read "<email>15% used7d", parts run together, the logo over the text: now spaced, the email truncated with a tooltip.
 * Every name and address here is made up. The real window's layout is measured by scripts/accounts-popover-cdp.mjs (#789 phase).
 */
const NOW = new Date(2026, 11, 15, 9, 30).getTime();
const HOUR = 3_600_000;
const ACTIVE = 'account_active', ORG = 'account_org', CALM = 'account_calm';
const LONG = 'a-rather-long-fixture-address-for-the-pill@example.invalid';
const KNOWN: KnownAccountRecord[] = [
    { id: ACTIVE, provider: 'claude', label: LONG, identity: { email: LONG, plan: 'max' } },
    { id: ORG, provider: 'claude', label: 'org@example.invalid', identity: { email: 'org@example.invalid', plan: 'max' } },
    { id: CALM, provider: 'claude', label: 'calm@example.invalid', identity: { email: 'calm@example.invalid', plan: 'max' } },
];
const RAW = 'Claude Code reported no usage for this account (the turn failed: {"reason":"oauth_org_not_allowed","kind":"auth"})';
const live = (accountId: string, windows: Array<{ window: string; leftPct: number; resetsAtMs: number }>) => ({
    provider: 'claude', accountId, runId: 'r', room: {} as Headroom,
    windows: windows.map((w) => (w.resetsAtMs <= NOW ? { refreshed: true as const, window: w.window } : { refreshed: false as const, window: w.window, leftPct: w.leftPct, over: false, resetsAtMs: w.resetsAtMs })),
});
const READINGS = [
    live(ACTIVE, [{ window: '7d', leftPct: 85, resetsAtMs: NOW + 40 * HOUR }]),
    // Its last reading is past its reset (it would say "Refreshed"), and the read since failed.
    live(ORG, [{ window: '7d', leftPct: 40, resetsAtMs: NOW - HOUR }]),
    // CONTROL: past its reset too, but nothing failed: "Refreshed" stands.
    live(CALM, [{ window: '7d', leftPct: 40, resetsAtMs: NOW - HOUR }]),
];
const failed = (code: string, reason = RAW) => ({ state: 'failed' as const, code, reason, at: NOW });
const view = (usage: Record<string, ReturnType<typeof failed>> = { [ORG]: failed('oauth_org_not_allowed') }) =>
    accountsView(KNOWN, READINGS, { claude: ACTIVE }, {}, { usage } as Parameters<typeof accountsView>[4])[0]!;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
function openChip(v = view()) {
    act(() => root.render(<AccountsChip view={v} offer={null} now={NOW} onAccountsAct={() => Promise.resolve({ ok: true })} />));
    const chip = host.querySelector('[data-account-chip="claude"]')!;
    act(() => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    return document.querySelector('[data-account-popover="claude"]')!;
}
const card = (id: string) => document.querySelector(`[data-account-popover="claude"] [data-account="${id}"]`)!;
const classes = (el: Element | null | undefined) => (el?.getAttribute('class') ?? '').split(/\s+/);
/** Text outside any closed <details>: what a person reads without opening anything. */
const visibleText = (el: Element): string => [...el.childNodes].map((n) => (n.nodeType === 3 ? n.textContent ?? '' : n instanceof HTMLDetailsElement && !n.open ? (n.querySelector('summary')?.textContent ?? '') : n instanceof Element ? visibleText(n) : '')).join(' ');

describe('a failed usage read, in words', () => {
    it('says it in plain words with a next step; the code and the JSON are not in what a person reads', () => {
        openChip();
        const note = card(ORG).querySelector('[data-account-usage-failed]')!;
        expect(note).not.toBeNull();
        expect(note.getAttribute('data-usage-failure')).toBe('oauth_org_not_allowed');
        const seen = visibleText(note);
        expect(seen).toMatch(/organization/i);
        expect(seen).not.toMatch(/oauth_org_not_allowed|\{|"reason"|turn failed/);
        expect(note.querySelector('[data-usage-failure-next]')?.textContent).toMatch(/admin|another account/i);
    });

    it('the raw detail is behind a "details" disclosure, closed until asked for', () => {
        openChip();
        const details = card(ORG).querySelector('details[data-usage-failure-details]') as HTMLDetailsElement | null;
        expect(details).not.toBeNull();
        expect(details!.open).toBe(false);
        expect(details!.querySelector('summary')?.textContent).toMatch(/details/i);
        expect(details!.textContent).toContain(RAW);
    });

    it('Settings → Providers says it the same way', () => {
        act(() => root.render(<AccountsSettings snapshot={{ providers: [view()], offers: [] }} offerWindows="both" onSetOfferWindows={() => {}} now={NOW} />));
        const note = document.querySelector(`[data-settings-account="${ORG}"] [data-account-usage-failed]`)!;
        expect(note.getAttribute('data-usage-failure')).toBe('oauth_org_not_allowed');
        expect(visibleText(note)).not.toMatch(/oauth_org_not_allowed|\{/);
        expect(note.querySelector('details[data-usage-failure-details]')?.textContent).toContain(RAW);
    });
});

describe('a long failure stays inside its card', () => {
    it('the note and its words may shrink and wrap; the raw detail wraps anywhere', () => {
        openChip();
        const note = card(ORG).querySelector('[data-account-usage-failed]')!;
        expect(classes(note)).toContain('min-w-0');
        const words = note.querySelector('[data-usage-failure-words]');
        expect(classes(words)).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']));
        const raw = note.querySelector('[data-usage-failure-details] [data-usage-failure-raw]');
        expect(classes(raw)).toEqual(expect.arrayContaining(['whitespace-pre-wrap', '[overflow-wrap:anywhere]']));
    });

    it('each card may shrink, and neither pane scrolls sideways', () => {
        const pop = openChip();
        expect(classes(card(ORG))).toContain('min-w-0');
        expect(classes(card(ACTIVE))).toContain('min-w-0');
        expect(classes(pop.querySelector('[data-accounts-others-list]'))).toContain('overflow-x-hidden');
        expect(classes(pop.querySelector('[data-accounts-pane="active"]'))).toContain('overflow-x-hidden');
    });
});

describe('a failed read: its windows say "Usage unavailable"', () => {
    it('the failed card\'s 7d row is "Usage unavailable", not "Refreshed"', () => {
        openChip();
        const row = card(ORG).querySelector('[data-account-window="7d"]')!;
        expect(row.getAttribute('data-level')).toBe('unavailable');
        expect(row.textContent).toContain('Usage unavailable');
        expect(row.textContent).not.toContain('Refreshed');
    });

    it('CONTROL: an account whose read did not fail still says "Refreshed" past its reset', () => {
        openChip();
        const row = card(CALM).querySelector('[data-account-window="7d"]')!;
        expect(row.getAttribute('data-level')).toBe('refreshed');
        expect(row.textContent).toContain('Refreshed');
    });

    it('the active account too, in the large pane', () => {
        const v = accountsView(KNOWN, [live(ACTIVE, [{ window: '7d', leftPct: 40, resetsAtMs: NOW - HOUR }]), READINGS[1]!, READINGS[2]!], { claude: ACTIVE }, {}, { usage: { [ACTIVE]: failed('timeout', 'Claude Code did not answer in time') } } as Parameters<typeof accountsView>[4])[0]!;
        openChip(v);
        const row = card(ACTIVE).querySelector('[data-account-window="7d"]')!;
        expect(row.getAttribute('data-level')).toBe('unavailable');
        expect(row.textContent).toContain('Usage unavailable');
    });
});

describe('the header pill', () => {
    it('its parts are laid out as a spaced row: the logo, the email, the share used, the window', () => {
        act(() => root.render(<AccountsChip view={view()} offer={null} now={NOW} />));
        const chip = host.querySelector('[data-account-chip="claude"]')!;
        const row = chip.querySelector('[data-account-chip-parts]')!;
        expect(row).not.toBeNull();
        expect(classes(row)).toEqual(expect.arrayContaining(['flex', 'min-w-0', 'items-center']));
        expect(classes(row).some((c) => /^gap-/.test(c))).toBe(true);
        const parts = [...row.children].map((c) => c.getAttribute('data-provider-logo') !== null ? 'logo' : c.hasAttribute('data-account-chip-label') ? 'email' : c.hasAttribute('data-account-chip-used') ? 'used' : c.hasAttribute('data-account-chip-window') ? 'window' : '?');
        expect(parts).toEqual(['logo', 'email', 'used', 'window']);
        expect(row.querySelector('[data-account-chip-used]')?.textContent).toBe('15% used');
        expect(row.querySelector('[data-account-chip-window]')?.textContent).toBe('7d');
    });

    it('the email is cut short with an ellipsis, may shrink, and says itself in full as a tooltip; the others keep their size', () => {
        act(() => root.render(<AccountsChip view={view()} offer={null} now={NOW} />));
        const chip = host.querySelector('[data-account-chip="claude"]')!;
        const email = chip.querySelector('[data-account-chip-label]')!;
        // It gives way down to a few letters, not to nothing: whose account it is can still be guessed (Tynn #1643).
        expect(classes(email)).toEqual(expect.arrayContaining(['truncate', 'min-w-8']));
        expect(email.getAttribute('title')).toBe(LONG);
        expect(classes(chip.querySelector('[data-account-chip-used]'))).toContain('shrink-0');
        expect(classes(chip.querySelector('[data-account-chip-window]'))).toContain('shrink-0');
    });
});
