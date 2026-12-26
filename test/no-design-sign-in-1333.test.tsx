// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import { capabilityOf } from '../src/core/remote-protocol.js';
import { classifyDataPath } from '../src/main/data-root.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { RateLimitPills } from '../src/renderer/components/Dashboard.js';

/**
 * ACCOUNTS SAY NOTHING ABOUT CLAUDE DESIGN (Tynn #1333; the owner: "get rid of the design login in accounts"). The row with its
 * state and its Design sign-in button is gone from the Accounts popover and Settings, and genie-host no longer keeps what the
 * row showed. An agent that Claude refuses for want of that login still says so and offers it (#1081,
 * test/design-login.test.tsx): that notice is the agent's, not an account's. Fixtures name no person.
 */
const NOW = Date.UTC(2026, 11, 25, 17, 0, 0);
const WORK = `account_${'a'.repeat(32)}`, LAB = `account_${'b'.repeat(32)}`;
const KNOWN = [[WORK, 'Work'], [LAB, 'Lab']].map(([id, label]) => ({ id: id!, provider: 'claude', label: label!, identity: { email: `${label!.toLowerCase()}@example.invalid`, plan: 'max' } }));
/** What an OLDER host answers: the same accounts, and the state of Claude Design beside them. */
const FROM_AN_OLDER_HOST = { providers: accountsView(KNOWN, [], { claude: WORK }), offers: [], design: { state: 'needed', authorized: false, words: 'Not authorized' } } as unknown as AccountsSnapshot;

const ROOT = join(__dirname, '..');
function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(name) ? [p] : []; });
}
const naming = (words: RegExp) => sources(join(ROOT, 'src')).filter((p) => words.test(readFileSync(p, 'utf8'))).map((p) => relative(ROOT, p).split(sep).join('/'));

describe('nothing about Claude Design where the accounts are, even when an older host sends its state', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });

    it('the Accounts popover', () => {
        act(() => root.render(<RateLimitPills limits={{}} accounts={FROM_AN_OLDER_HOST} now={NOW} onSwitchAccount={() => {}} />));
        act(() => { host.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const popover = document.querySelector('[data-account-popover="claude"]')!;
        // CONTROL: the popover is there with both accounts and a Switch.
        expect(popover.querySelectorAll('[data-account]')).toHaveLength(2);
        expect(popover.querySelector(`[data-account="${LAB}"] [data-action="account-switch"]`)).not.toBeNull();
        expect(popover.textContent).not.toMatch(/design/i);
        expect(popover.querySelector('[data-action="design-sign-in"]')).toBeNull();
    });

    it('Settings, Accounts', () => {
        act(() => root.render(<AccountsSettings snapshot={FROM_AN_OLDER_HOST} offerWindows="both" onSetOfferWindows={() => {}} now={NOW} />));
        // CONTROL: both accounts are listed.
        expect(host.querySelectorAll('[data-settings-account]')).toHaveLength(2);
        expect(host.textContent).not.toMatch(/design/i);
        expect(host.querySelector('[data-action="design-sign-in"]')).toBeNull();
    });
});

describe('what the row showed is no longer kept', () => {
    it('no code reads, writes or deletes the state file an older Genie left: only the list of a home\'s files names it', () => {
        expect(naming(/claude-design-state/)).toEqual(['src/main/data-root.ts']);
    });

    it('and that list still knows the file, so a home that has one starts as any other', () => {
        expect(classifyDataPath('claude-design-state.json')).toMatchObject({ kind: 'machine' });
    });

    it('nothing follows the authorization any more, and the accounts carry none', () => {
        expect(naming(/DesignAuth|designSignIn\b|onDesignSignIn/)).toEqual([]);
    });
});

describe('what stays', () => {
    it('an older window\'s Design sign-in, and an agent\'s own, are still answered', () => {
        expect(capabilityOf('logins.design')).toBe('write');
        expect(readFileSync(join(ROOT, 'src/main/host-api.ts'), 'utf8')).toContain("case 'logins.design':");
        expect(readFileSync(join(ROOT, 'src/renderer/remote-bridge.ts'), 'utf8')).toContain("designLogin: () => answer<SignInResult>('logins.design')");
    });

    it('the agents that waited on the login are told once its window has ended', () => {
        expect(readFileSync(join(ROOT, 'src/main/genie-host.ts'), 'utf8')).toMatch(/onDesignLoginEnded: .*tellDesignLoginRan\(host\)/);
    });
});
