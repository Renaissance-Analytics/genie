// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import type { ClaudeAccountLive } from '../src/core/claude-accounts.js';
import type { Headroom } from '../src/core/headroom.js';
import { HeadroomFeed } from '../src/core/headroom-board.js';
import { RefusedSignIns } from '../src/core/refused-sign-ins.js';
import { switchTargets } from '../src/core/switch-offer.js';
import { USAGE_FAILURE, usageFailureWords, UsageReadError } from '../src/core/usage-failure.js';
import { UsageProbes } from '../src/core/usage-probe.js';
import { accountsToOffer, ClaudeAccountsLive, claudeSignedInNow, CodexAccountsLive, usageReadRefusal } from '../src/main/claude-accounts-live.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * A READ THAT ENDS IN SIGNED OUT IS SAID BY THE WHOLE CARD (Tynn #1325). The owner, on 69.1: an account with the green "Signed in" and,
 * under it, "This account isn't signed in to Claude Code, so its usage can't be read. Sign in to this account." Its one button was Switch.
 * Measured with Claude Code 2.1.330 and a made-up sign-in: the refused read ends as `authentication_failed`, and Claude Code then lets
 * go of what it had saved. Fixtures name no person.
 */
const NOW = Date.UTC(2026, 11, 25, 9);
const A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`;
type Provider = 'claude' | 'codex';
const record = (provider: Provider, id: string, label: string, { configDir = `/accounts/${label}`, ...over }: Partial<Omit<AccountRecord, 'configDir'>> & { readonly configDir?: string | null } = {}): AccountRecord => ({
    id, provider, label, labelEdited: true, home: `/h/.${provider}`, legacy: false, createdAt: '2026-12-01T00:00:00Z',
    identity: { name: null, email: `${label.toLowerCase()}@example.invalid`, plan: 'Max' }, ...(configDir === null ? {} : { configDir }), ...(provider === 'claude' ? { method: 'subscription' as const } : {}), ...over,
});
const room = (left: number): Headroom => ({ plan: 'Max', window: '7d', leftPct: left, resetsAtMs: NOW + 9e7, over: false, windows: [{ window: '7d', usedPct: 100 - left, leftPct: left, resetsAtMs: NOW + 9e7, over: false }] });

/** The host's parts as it joins them: the CLI's word for who is signed in, the reads, and the book between them. */
function world(provider: Provider, options: { kept?: unknown; main?: boolean } = {}) {
    const main = record(provider, A, 'Main'), aux = record(provider, B, 'Aux', options.main ? { configDir: null } : {});
    const list = [main, aux];
    // What `auth status` (or account/read) answers: signed in, signed out, or not at all.
    const cli: Record<string, boolean | 'silent'> = { [A]: true, [B]: true };
    let answer: () => Promise<Headroom> = async () => room(60);
    let cannot: { code: string; detail: string } | null = null;
    const saved: string[][] = [], cards: string[] = [];
    let now = NOW;
    const status = async (dir: string | null) => {
        const a = list.find((x) => (x.configDir ?? null) === dir)!, said = cli[a.id];
        if (said === 'silent') throw new Error('it did not answer');
        return { signedIn: said, ...(said ? { email: a.identity.email } : {}), requestedConfigDir: dir, method: said ? 'subscription' : 'none', billing: said ? 'subscription' : 'none', loginExpiresAt: null, configDirectoryMatches: true, subscriptionType: said ? 'max' : undefined } as never;
    };
    const refused: RefusedSignIns = new RefusedSignIns({ load: () => options.kept, save: (ids) => { saved.push([...ids]); }, again: (id) => { probes.signedInAgain(id); }, changed: () => { look(); } });
    const ports = { accounts: () => list, describe: status, recordIdentity: async () => {}, changed: () => { look(); }, signedOut: refused };
    const live = provider === 'codex' ? new CodexAccountsLive({ ...ports, defaultDir: () => null }) : new ClaudeAccountsLive({ ...ports, defaultDir: () => null });
    const probes: UsageProbes = new UsageProbes({
        read: async (a) => (a.id === B ? answer() : room(40)), canRead: (a) => (a.id === B ? cannot : null), lastReadingAt: () => null,
        begins: () => refused.mark(), signedOut: (a, by, since) => { refused.ended(a.id, by, since); void live.refresh(); },
        offer: (a) => { refused.signedIn(a.id); }, changed: () => { look(); }, now: () => now,
    });
    const snapshot = (): AccountsSnapshot => ({ offers: [], providers: accountsView(list, [], { [provider]: A }, { ...live.view() }, { usage: probes.states() }) });
    /** Every state a window is told of: the badge, and what the last read said. */
    const look = () => { const a = snapshot().providers.find((p) => p.provider === provider)?.accounts.find((x) => x.id === B); const line = `${a?.live?.signedIn ?? 'unknown'} ${a?.usage?.state === 'failed' ? a.usage.code : a?.usage?.state ?? 'none'}`; if (cards.at(-1) !== line) cards.push(line); };
    return {
        list, aux, cli, live, probes, refused, saved, cards, snapshot, later: (ms: number) => { now += ms; },
        ends: (by: { code: string } | null, how: 'cannot' | 'read' = 'read') => { cannot = by && how === 'cannot' ? { code: by.code, detail: 'said' } : null; answer = by && how === 'read' ? async () => { throw new UsageReadError(by.code, 'said'); } : async () => room(60); },
        read: async () => { await probes.request(aux, { manual: true }); await live.refresh(); },
        shown: () => live.view()[B]?.signedIn,
        targets: () => switchTargets({ provider, accountId: A, window: '5h', leftPct: 2 }, [], accountsToOffer(list, { [provider]: live.view() })).map((t) => t.label),
    };
}
const SIGNED_OUT = { code: USAGE_FAILURE.signedOut }, REFUSED = { code: 'authentication_failed' };

describe.each(['claude', 'codex'] as const)('%s: the read ends in signed out', (provider) => {
    it('the account is signed out at once, and no state in between has the one without the other', async () => {
        const w = world(provider);
        await w.live.refresh();
        expect([w.shown(), w.targets()]).toEqual([true, ['Aux']]);
        w.cards.length = 0;
        w.ends(SIGNED_OUT, 'cannot'); w.cli[B] = false;
        await w.read();
        expect([w.shown(), w.targets()]).toEqual([false, []]);
        expect(w.cards.filter((c) => /^true (signed-out|authentication)/.test(c) || /^(true|unknown) /.test(c) && !/reading|none/.test(c))).toEqual([]);
        expect(w.cards.at(-1)).toBe(`false ${USAGE_FAILURE.signedOut}`);
    });

    it('signed in again by the person themselves: the next look shows it, and the old words are gone', async () => {
        const w = world(provider);
        w.ends(SIGNED_OUT, 'cannot'); w.cli[B] = false;
        await w.read();
        w.cli[B] = true;
        await w.live.refresh();
        expect([w.shown(), w.probes.state(B), w.targets()]).toEqual([true, null, ['Aux']]);
        // And it may be read again, although it was asked less than 15 minutes ago.
        w.ends(null);
        expect(await w.probes.request(w.aux)).toBe('read');
    });

    it.each([USAGE_FAILURE.whoUnknown, USAGE_FAILURE.homeOtherAccount, USAGE_FAILURE.cannotAsk, USAGE_FAILURE.timeout, USAGE_FAILURE.ended, USAGE_FAILURE.noReading, 'server_error', 'overloaded', 'oauth_org_not_allowed', 'unknown'])('a read that could not be made (%s) signs nobody out', async (code) => {
        const w = world(provider);
        await w.live.refresh();
        w.ends({ code });
        await w.read();
        expect([w.shown(), w.targets(), w.saved]).toEqual([true, ['Aux'], []]);
        w.ends({ code }, 'cannot');
        await w.read();
        expect([w.shown(), w.targets()]).toEqual([true, ['Aux']]);
    });
});

describe('the saved sign-in is refused, and the CLI still says signed in', () => {
    it('counts, however often the CLI is asked, until a read works', async () => {
        const w = world('claude');
        w.ends(REFUSED);
        await w.read();
        for (let i = 0; i < 3; i += 1) await w.live.refresh();
        expect([w.shown(), w.targets(), w.cards.at(-1)]).toEqual([false, [], 'false authentication_failed']);
        w.ends(null);
        await w.read();
        expect([w.shown(), w.targets(), w.probes.state(B)]).toEqual([true, ['Aux'], null]);
    });

    it('every reading says whose sign-in works, one held by the buffer too, and one of nobody says nothing', () => {
        const worked: string[] = [], feed = new HeadroomFeed(() => 60_000, () => NOW, (id) => { worked.push(id); });
        feed.offer('claude', room(60), { accountId: B, runId: 'r', fresh: true });
        feed.offer('claude', room(59), { accountId: B, runId: 'r', fresh: false });
        feed.offer('claude', room(58));
        expect(feed.readingAt('claude', B)).toBe(NOW);
        expect(worked).toEqual([B, B]);
    });

    it('a sign-in ends it', async () => {
        const w = world('claude');
        w.ends(REFUSED);
        await w.read();
        w.refused.signedIn(B);
        expect([w.shown(), w.probes.state(B)]).toEqual([true, null]);
    });

    it('it is kept over a restart, and gone from there once it is over', async () => {
        const w = world('claude');
        w.ends(REFUSED);
        await w.read();
        expect(w.saved.at(-1)).toEqual([B]);
        const after = world('claude', { kept: w.saved.at(-1) });
        await after.live.refresh();
        expect(after.shown()).toBe(false);
        after.refused.signedIn(B);
        expect([after.shown(), after.saved.at(-1)]).toEqual([true, []]);
    });

    it('a file with something else in it signs nobody out', async () => {
        for (const kept of [undefined, null, { [B]: true }, 'x', [7]]) { const w = world('claude', { kept }); await w.live.refresh(); expect(w.shown()).toBe(true); }
    });

    it('Claude Code lets go of it, as it does: then its "signed in" is somebody who signed in', async () => {
        const w = world('claude');
        w.ends(REFUSED);
        await w.read();
        w.cli[B] = false; await w.live.refresh();
        w.cli[B] = true; await w.live.refresh();
        expect([w.shown(), w.probes.state(B)]).toEqual([true, null]);
    });

    it('the same in the main folder, where a signed-out one names nobody', async () => {
        const w = world('claude', { main: true });
        w.ends(REFUSED);
        await w.read();
        expect(w.shown()).toBe(false);
        w.cli[B] = false; await w.live.refresh();
        expect(w.shown()).toBe(false);
        w.cli[B] = true; await w.live.refresh();
        expect(w.shown()).toBe(true);
    });

    it('it is said also when the CLI does not answer at all', async () => {
        const w = world('claude');
        w.ends(REFUSED); w.cli[B] = 'silent';
        await w.read();
        expect(w.shown()).toBe(false);
    });
});

describe.each(['claude', 'codex'] as const)('%s: the main folder, which holds one sign-in for every account of it', (provider) => {
    const one = record(provider, A, 'Main', { configDir: null }), two = record(provider, B, 'Aux', { configDir: null });
    type Answer = { signedIn: boolean; email?: string } | 'silent';
    const main = (answer: Answer) => {
        const now = { answer }, list = [one, two];
        let asks = 0, hold: Promise<void> | null = null;
        const describe = async () => {
            asks += 1;
            const answer = now.answer, wait = hold;
            hold = null; await wait;
            return said(answer);
        };
        const said = (answer: Answer) => {
            if (answer === 'silent') throw new Error('it did not answer');
            const { signedIn, email } = answer;
            return { signedIn, ...(email ? { email } : {}), requestedConfigDir: null, method: signedIn ? 'subscription' : 'none', billing: signedIn ? 'subscription' : 'none', loginExpiresAt: null, configDirectoryMatches: true } as never;
        };
        const refused: RefusedSignIns = new RefusedSignIns({ changed: () => {} });
        const ports = { accounts: () => list, describe, defaultDir: () => null };
        const both = { ...ports, recordIdentity: async () => {}, changed: () => {}, signedOut: refused };
        return { now, ports, refused, list, asked: () => asks, holdNext: (until: Promise<void>) => { hold = until; }, live: provider === 'codex' ? new CodexAccountsLive(both) : new ClaudeAccountsLive(both) };
    };
    const NOBODY = { signedIn: false }, ELSE = { signedIn: true, email: 'somebody-else@example.invalid' }, ITS = { signedIn: true, email: 'aux@example.invalid' };

    it('nobody is signed in there: signed out, for each account of it, never "on another account"', async () => {
        const w = main(NOBODY);
        for (const a of [one, two]) expect(await usageReadRefusal(a, w.ports)).toMatchObject({ code: USAGE_FAILURE.signedOut });
        await w.live.refresh();
        expect([w.live.view()[A], w.live.view()[B]].map((x) => [x?.signedIn, x?.check.state])).toEqual([[false, 'signedOut'], [false, 'signedOut']]);
    });

    it('somebody else is signed in there: on another account now, and no refused read signs it out', async () => {
        const w = main(ELSE);
        for (const a of [one, two]) expect(await usageReadRefusal(a, w.ports)).toMatchObject({ code: USAGE_FAILURE.homeOtherAccount });
        expect(usageFailureWords(USAGE_FAILURE.homeOtherAccount, provider).words).toMatch(/on another account now/);
        await w.live.refresh();
        expect([w.live.view()[A], w.live.view()[B]].map((x) => [x?.signedIn, x?.elsewhere])).toEqual([[false, true], [false, true]]);
        // One account's own sign-in: the other one's is elsewhere, its own is not.
        w.now.answer = ITS;
        await w.live.refresh();
        expect([w.live.view()[A], w.live.view()[B]].map((x) => [x?.signedIn, x?.elsewhere])).toEqual([[false, true], [true, undefined]]);
    });

    it('it is its own, or it cannot be asked: read, or not known', async () => {
        const w = main(ITS);
        expect([await usageReadRefusal(two, w.ports), await claudeSignedInNow(two, w.ports)]).toEqual([null, true]);
        w.now.answer = 'silent';
        expect([(await usageReadRefusal(two, w.ports))?.code, await claudeSignedInNow(two, w.ports)]).toEqual([USAGE_FAILURE.whoUnknown, null]);
        await w.live.refresh();
        expect(w.live.view()).toEqual({});
    });

    it('nobody, and then somebody: what a read said of nobody is over, whoever it is', async () => {
        for (const then of [ITS, ELSE]) {
            const w = main(NOBODY);
            w.refused.ended(B, 'said', w.refused.mark());
            w.now.answer = then;
            await w.live.refresh();
            expect([w.refused.has(B), w.live.view()[B]?.signedIn, w.live.view()[B]?.elsewhere]).toEqual(then === ITS ? [false, true, undefined] : [true, false, true]);
        }
    });

    describe('somebody else signs in where a read had found nobody (Tynn #1579)', () => {
        /** The card's badge and its line, as the windows are told of them; the look a failed read asks for is made by the test, so it can come late. */
        const card = (start: Answer) => {
            const w = main(start), told: string[] = [];
            let reads = 0;
            const refused: RefusedSignIns = new RefusedSignIns({ again: (id) => { probes.signedInAgain(id); }, changed: () => { look(); } });
            const ports = { ...w.ports, recordIdentity: async () => {}, changed: () => { look(); }, signedOut: refused };
            const live = provider === 'codex' ? new CodexAccountsLive(ports) : new ClaudeAccountsLive(ports);
            const probes: UsageProbes = new UsageProbes({
                read: async () => room(60), canRead: (a) => { reads += 1; return usageReadRefusal(a, { ...w.ports, heard: (dir, status) => live.heard(dir, status as never) }); }, lastReadingAt: () => null,
                begins: () => refused.mark(), signedOut: (a, by, since) => { refused.ended(a.id, by, since); }, offer: (a) => { refused.signedIn(a.id); }, changed: () => { look(); }, now: () => NOW,
            });
            const given = () => accountsView(w.list, [], { [provider]: A }, { ...live.view() }, { usage: probes.states() }).find((x) => x.provider === provider)?.accounts.find((x) => x.id === B);
            /** The line as the card is given it; when it was found is no part of it. */
            const line = () => { const u = given()?.usage; return u?.state === 'failed' ? { state: u.state, code: u.code, reason: u.reason } : u; };
            const shown = () => {
                const a = given();
                return `${a?.live?.elsewhere ? 'on another account' : a?.live?.signedIn ? 'signed in' : 'not signed in'}: ${a?.usage?.state === 'failed' ? a.usage.code : a?.usage?.state ?? 'no line'}`;
            };
            const look = () => { told.push(shown()); };
            return { ...w, refused, live, probes, shown, line, told, reads: () => reads, press: () => probes.request(two, { manual: true }) };
        };

        const ELSEWHERE = `on another account: ${USAGE_FAILURE.homeOtherAccount}`;
        /** The badge of somebody else's sign-in with nothing under it that says why. */
        const BARE = (x: string) => x === 'on another account: no line';

        it('the look that finds them says why in the same step, with no press', async () => {
            const w = card(NOBODY);
            await w.press(); await w.live.refresh();
            expect(w.shown()).toBe(`not signed in: ${USAGE_FAILURE.signedOut}`);
            w.now.answer = ELSE; w.told.length = 0;
            await w.live.refresh();
            expect(w.shown()).toBe(`on another account: ${USAGE_FAILURE.homeOtherAccount}`);
            // Never without a line, not even on the way.
            expect(w.told.length).toBeGreaterThan(0);
            expect(w.told.filter((x) => x.endsWith('no line'))).toEqual([]);
            expect(w.reads()).toBe(1);
        });

        it('where its sign-in had been refused too, and that is over', async () => {
            const w = card(ELSE);
            w.refused.ended(B, 'refused', w.refused.mark());
            await w.live.refresh();
            expect(w.shown()).toBe(`on another account: ${USAGE_FAILURE.homeOtherAccount}`);
            expect([await w.refused.signedInNow(B, async () => true), w.refused.has(B)]).toEqual([true, false]);
        });

        it('it says what a press would, to the letter', async () => {
            const looked = card(NOBODY), pressed = card(ELSE);
            await looked.press(); looked.now.answer = ELSE; await looked.live.refresh();
            await pressed.press(); await pressed.live.refresh();
            // What the read itself answers, asked here and not taken from a card.
            const answer = (await usageReadRefusal(two, pressed.ports))!;
            expect(answer.code).toBe(USAGE_FAILURE.homeOtherAccount);
            expect(looked.line()).toEqual({ state: 'failed', code: answer.code, reason: answer.detail });
            expect(looked.line()).toEqual(pressed.line());
            // And the same where nothing was ever read.
            const never = card(ELSE);
            await never.live.refresh();
            expect(never.line()).toEqual(pressed.line());
        });

        it('a look begun before the read ended says nothing', async () => {
            const w = card(NOBODY), since = w.refused.mark();
            await w.press();
            w.refused.elsewhere(B, since);
            expect(w.probes.state(B)).toMatchObject({ code: USAGE_FAILURE.signedOut });
        });

        it('its own sign-in again: the line goes with the badge', async () => {
            const w = card(NOBODY);
            await w.press(); w.now.answer = ELSE; await w.live.refresh();
            w.now.answer = ITS;
            await w.live.refresh();
            expect(w.shown()).toBe('signed in: no line');
        });

        it('a read that works says on the badge too whose sign-in it is now, with no question more than the read asks', async () => {
            const w = card(ELSE);
            await w.press(); await w.live.refresh();
            expect(w.shown()).toBe(`on another account: ${USAGE_FAILURE.homeOtherAccount}`);
            w.now.answer = ITS;
            const asked = w.asked();
            expect(await w.press()).toBe('read');
            expect([w.shown(), w.asked() - asked]).toEqual(['signed in: no line', 1]);
            // The other account of that folder is not the one signed in there.
            expect(w.live.view()[A]).toMatchObject({ signedIn: false, elsewhere: true });
        });

        it('a look begun before that read does not bring the old badge back', async () => {
            const w = card(ELSE);
            await w.live.refresh();
            let release!: () => void;
            const held = new Promise<void>((go) => { release = go; });
            w.holdNext(held);
            const look = w.live.refresh();
            w.now.answer = ITS;
            await w.press();
            release(); await look;
            expect(w.shown()).toBe('signed in: no line');
        });

        it('signed in and read well, and then somebody else is: the look says why in the same step', async () => {
            const w = card(ITS);
            expect(await w.press()).toBe('read');
            await w.live.refresh();
            expect(w.shown()).toBe('signed in: no line');
            w.now.answer = ELSE; w.told.length = 0;
            await w.live.refresh();
            expect(w.shown()).toBe(ELSEWHERE);
            // Not on the way either, whichever account of the folder is told first; and nothing was read for it.
            expect(w.told.length).toBeGreaterThan(0);
            expect(w.told.filter(BARE)).toEqual([]);
            expect(w.reads()).toBe(1);
        });

        it('one whose usage was never read has the line too, and it goes when its own sign-in is back; with nobody there it names the way back', async () => {
            for (const [then, words] of [[ITS, 'signed in: no line'], [NOBODY, `not signed in: ${USAGE_FAILURE.signedOut}`]] as const) {
                const w = card(ELSE);
                await w.live.refresh();
                expect([w.shown(), w.reads()]).toEqual([ELSEWHERE, 0]);
                w.now.answer = then;
                await w.live.refresh();
                expect([w.shown(), w.reads()]).toEqual([words, 0]);
                expect(w.told.filter(BARE)).toEqual([]);
            }
        });

        it('a turn that worked meanwhile takes the line away only with the badge', async () => {
            const w = card(ELSE);
            await w.press(); await w.live.refresh();
            // An agent that still runs with the sign-in of before: that says nothing of whose is in the folder now.
            w.refused.signedIn(B);
            expect(w.shown()).toBe(ELSEWHERE);
            // Nor does one that ends while a look is under way.
            const v = card(ITS);
            let release!: () => void;
            v.now.answer = ELSE; v.holdNext(new Promise<void>((go) => { release = go; }));
            const look = v.live.refresh();
            v.refused.signedIn(B);
            release(); await look;
            expect(v.shown()).toBe(ELSEWHERE);
        });

        it('a press that could not find out whose sign-in it is leaves the badge its line', async () => {
            const w = card(ELSE);
            await w.live.refresh();
            w.now.answer = 'silent';
            await w.press();
            expect(w.shown()).toBe(ELSEWHERE);
        });

        it('being read is said as that, on another account or not', async () => {
            const w = card(ELSE);
            await w.live.refresh();
            let release!: () => void;
            w.holdNext(new Promise<void>((go) => { release = go; }));
            const pressed = w.press();
            expect(w.shown()).toBe('on another account: reading');
            release(); await pressed;
            expect(w.shown()).toBe(ELSEWHERE);
        });
    });

    it('a read that finds somebody else says so on the badge at once, before the next look, until that is over', async () => {
        const again: string[] = [];
        const out = new RefusedSignIns({ changed: () => {}, again: (id) => { again.push(id); } });
        const its = { [B]: { signedIn: true } as ClaudeAccountLive };
        out.ended(B, 'other' as never, out.mark());
        expect(out.over(its, [B])[B]).toMatchObject({ signedIn: false, elsewhere: true });
        // A Switch finds the same, and takes nothing back.
        expect([await out.signedInNow(B, async () => false), out.has(B), again]).toEqual([false, true, []]);
        // Its own again, or nobody's: the words under it are over too.
        for (const signedIn of [true, false]) {
            out.ended(B, 'other' as never, out.mark());
            out.told(B, signedIn, out.mark());
            expect([out.has(B), again.splice(0)]).toEqual([false, [B]]);
        }
    });

    it('an account nobody has named yet is not said to be signed out by a look, only by its own read', async () => {
        const w = main(NOBODY), unnamed = record(provider, B, 'Account 1', { configDir: null, identity: { name: null, email: null, plan: null } });
        w.list.splice(0, 2, unnamed);
        await w.live.refresh();
        expect(w.live.view()[B]?.signedIn).toBe(provider === 'codex' ? false : undefined);
        expect(await usageReadRefusal(unnamed, w.ports)).toMatchObject({ code: USAGE_FAILURE.signedOut });
        // Its refused sign-in was let go all the same: "signed in" is then somebody who signed in.
        w.refused.ended(B, 'refused', w.refused.mark());
        await w.live.refresh();
        w.refused.told(B, true, w.refused.mark());
        expect(w.refused.has(B)).toBe(false);
    });
});

describe('an account with a folder of its own, forgotten while it is being asked who is signed in there (Tynn #1579)', () => {
    it('its answer says nothing of the main folder', async () => {
        const main = record('claude', A, 'Main', { configDir: null }), aux = record('claude', B, 'Aux'), list = [main, aux];
        const status = (dir: string | null) => ({ signedIn: true, email: dir === null ? 'main@example.invalid' : 'aux@example.invalid', requestedConfigDir: dir, method: 'subscription', billing: 'subscription', loginExpiresAt: null, configDirectoryMatches: true, subscriptionType: 'max' }) as never;
        const live = new ClaudeAccountsLive({ accounts: () => list, describe: async (dir) => status(dir), defaultDir: () => null, recordIdentity: async () => {}, changed: () => {}, signedOut: new RefusedSignIns({ changed: () => {} }) });
        await live.refresh();
        expect(live.view()[A]).toMatchObject({ signedIn: true });
        let release!: () => void, heard = 0;
        const held = new Promise<void>((go) => { release = go; });
        const asked = usageReadRefusal(aux, { accounts: () => list, describe: async (dir) => { await held; return status(dir); }, defaultDir: () => null, heard: async (dir, said) => { heard += 1; await live.heard(dir, said); } });
        list.splice(1, 1);
        release(); await asked;
        expect(heard).toBe(1);
        expect(live.view()[A]).toMatchObject({ signedIn: true });
        expect(live.view()[A]?.elsewhere).toBeUndefined();
        // CONTROL: what is said of the main folder itself still counts.
        await live.heard(null, { ...(status(null) as object), email: 'somebody-else@example.invalid' } as never);
        expect(live.view()[A]).toMatchObject({ signedIn: false, elsewhere: true });
    });
});

describe('what was asked before counts for before', () => {
    it('a read begun with the old sign-in does not sign out the new one', async () => {
        const w = world('claude');
        const since = w.refused.mark();
        w.refused.signedIn(B);
        w.refused.ended(B, 'refused', since);
        expect(w.refused.has(B)).toBe(false);
    });

    it('a look begun before the read ended does not end it', () => {
        const w = world('claude');
        const since = w.refused.mark();
        w.refused.ended(B, 'said', w.refused.mark());
        w.refused.told(B, true, since);
        expect(w.refused.has(B)).toBe(true);
        w.refused.told(B, true, w.refused.mark());
        expect(w.refused.has(B)).toBe(false);
    });

    it('signed in while its read is under way: it is read again after that one', async () => {
        let fail: ((e: unknown) => void) | undefined, reads = 0;
        const probes = new UsageProbes({ read: () => { reads += 1; return reads === 1 ? new Promise((_r, no) => { fail = no; }) : Promise.resolve(room(50)); }, canRead: () => null, lastReadingAt: () => null, offer: () => {}, changed: () => {}, now: () => NOW });
        const one = record('claude', B, 'Aux'), old = probes.request(one);
        await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
        const fresh = probes.request(one, { atOnce: true });
        fail!(new UsageReadError('authentication_failed', 'said'));
        expect([await old, await fresh, reads, probes.state(B)]).toEqual(['failed', 'read', 2, null]);
    });
});

describe('a switch asks first', () => {
    it('a refused account is not signed in for it, whatever the CLI says; one that was not refused is as the CLI says', async () => {
        const w = world('claude');
        const ask = vi.fn(async () => true as boolean | null);
        expect(await w.refused.signedInNow(B, ask)).toBe(true);
        w.refused.ended(B, 'refused', w.refused.mark());
        expect(await w.refused.signedInNow(B, ask)).toBe(false);
        ask.mockResolvedValue(null);
        expect([await w.refused.signedInNow(B, ask), await w.refused.signedInNow(A, ask)]).toEqual([false, null]);
    });

    it('one its CLI only said was signed out is as the CLI says now', async () => {
        const w = world('claude');
        w.refused.ended(B, 'said', w.refused.mark());
        expect(await w.refused.signedInNow(B, async () => true)).toBe(true);
    });
});

describe('the panel and Settings', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement, root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
    const press = async (el: Element | null | undefined) => { await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
    const badge = (el: Element | null) => el?.querySelector('[data-account-live]')?.textContent;
    const buttons = (el: Element | null) => [...(el?.querySelectorAll('[data-action="account-switch"], [data-action="account-sign-in"]') ?? [])].map((b) => b.textContent?.trim());

    it('what the last read said comes after every control of the card, so none of them moves when it comes or goes (Tynn #1579)', async () => {
        const w = world('claude');
        await w.live.refresh();
        const draw = () => { act(() => root.render(<AccountsChip view={w.snapshot().providers.find((p) => p.provider === 'claude')!} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true as const })} onSwitch={() => {}} />)); };
        draw();
        await press(host.querySelector('[data-account-chip="claude"]'));
        const card = (id: string) => document.querySelector(`[data-account-popover="claude"] [data-account="${id}"]`)!;
        const controls = (id: string) => [...card(id).querySelectorAll('[data-action]')].map((b) => b.getAttribute('data-action'));
        const before = [controls(A), controls(B)];
        expect(before).toEqual([['check-usage'], ['check-usage', 'account-switch']]);
        for (const code of [USAGE_FAILURE.timeout, USAGE_FAILURE.noReading]) {
            w.probes.forget(A); w.probes.forget(B);
            const failed = { state: 'failed' as const, code, reason: 'said', at: NOW };
            const view = w.snapshot().providers.find((p) => p.provider === 'claude')!;
            act(() => root.render(<AccountsChip view={{ ...view, accounts: view.accounts.map((a) => ({ ...a, usage: failed })) }} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true as const })} onSwitch={() => {}} />));
            for (const id of [A, B]) {
                const note = card(id).querySelector('[data-account-usage-failed]')!;
                expect(note).not.toBeNull();
                for (const control of card(id).querySelectorAll('[data-action]')) expect(control.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            }
            expect([controls(A), controls(B)]).toEqual(before);
        }
    });

    it.each([['claude', SIGNED_OUT], ['codex', SIGNED_OUT], ['claude', REFUSED]] as const)('%s (%o): open all the while, the card turns to Not signed in with Sign in again', async (provider, by) => {
        const w = world(provider);
        await w.live.refresh();
        const acts: unknown[] = [], onAct = vi.fn(async (action: unknown) => { acts.push(action); return { ok: true as const }; });
        const draw = () => { act(() => root.render(<><AccountsChip view={w.snapshot().providers.find((p) => p.provider === provider)!} offer={null} now={NOW} onAccountsAct={onAct} onSwitch={() => {}} /><AccountsSettings snapshot={w.snapshot()} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={NOW} /></>)); };
        draw();
        await press(host.querySelector(`[data-account-chip="${provider}"]`));
        const card = () => document.querySelector(`[data-account-popover="${provider}"] [data-account="${B}"]`);
        const row = () => host.querySelector(`[data-settings-account="${B}"]`);
        expect([badge(card()), buttons(card()), badge(row()), buttons(row())]).toEqual(['Signed in', ['Switch'], 'Signed in', ['Switch']]);

        w.ends(by); if (by === SIGNED_OUT) w.cli[B] = false;
        await act(async () => { await w.read(); });
        draw();
        expect([badge(card()), buttons(card()), badge(row()), buttons(row())]).toEqual(['Not signed in', ['Sign in again'], 'Not signed in', ['Sign in again']]);
        expect(card()!.textContent).toContain(usageFailureWords(by.code, provider).words);
        await press(card()!.querySelector('[data-action="account-sign-in"]'));
        await press(row()!.querySelector('[data-action="account-sign-in"]'));
        expect(acts.filter((x) => (x as { kind: string }).kind !== 'read-usage')).toEqual([{ kind: 'sign-in', id: B }, { kind: 'sign-in', id: B }]);
    });

    const outOf = (more: Partial<ClaudeAccountLive> = {}): ClaudeAccountLive => ({ signedIn: false, method: 'none', billing: 'unknown', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: 'signedOut', differences: [] }, ...more });
    const FAILED = { state: 'failed' as const, code: USAGE_FAILURE.homeOtherAccount, reason: 'said', at: NOW };

    it.each(['claude', 'codex'] as const)('%s: the main folder is somebody else\'s: the panel says it once, in the line under the figures, Settings in a badge that agrees with it, and both offer Sign in again, active or not', async (provider) => {
        const known = [A, B].map((id, i) => ({ id, provider, label: ['Main', 'Aux'][i]!, identity: { email: `${i}@example.invalid`, plan: null } }));
        const snapshot: AccountsSnapshot = { offers: [], providers: accountsView(known, [], { [provider]: A }, { [A]: outOf({ elsewhere: true }), [B]: outOf({ elsewhere: true }) }, { usage: { [A]: FAILED, [B]: FAILED } }) };
        act(() => root.render(<><AccountsChip view={snapshot.providers[0]!} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true })} onSwitch={() => {}} /><AccountsSettings snapshot={snapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={async () => ({ ok: true })} now={NOW} /></>));
        await press(host.querySelector(`[data-account-chip="${provider}"]`));
        for (const id of [A, B]) {
            const card = document.querySelector(`[data-account-popover="${provider}"] [data-account="${id}"]`), row = host.querySelector(`[data-settings-account="${id}"]`);
            expect([badge(card), buttons(card), badge(row), buttons(row)]).toEqual([undefined, ['Sign in again'], 'On another account now', ['Sign in again']]);
            expect(card!.textContent).toMatch(/is on another account now, so this one can't be read[.]/);
            expect(card!.textContent!.match(/on another account now/gi)).toHaveLength(1);
            expect(card!.textContent).not.toMatch(/Signed in|Switch to this account/);
        }
    });

    it.each(['claude', 'codex', 'gemini'] as const)('%s: nothing is known of its sign-in: no badge, never Signed in', async (provider) => {
        const known = [{ id: A, provider, label: 'Main', identity: { email: 'main@example.invalid', plan: null } }];
        act(() => root.render(<AccountsChip view={accountsView(known, [], { [provider]: A }, {})[0]!} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true })} onSwitch={() => {}} />));
        await press(host.querySelector(`[data-account-chip="${provider}"]`));
        const card = document.querySelector(`[data-account="${A}"]`)!;
        expect(card.textContent).toContain('main@example.invalid');
        expect(card.textContent).not.toMatch(/signed in/i);
    });

    it('the active account of the main folder, once refused, can be signed in from the panel', () => {
        const out: ClaudeAccountLive = { signedIn: false, method: 'none', billing: 'unknown', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: 'signedOut', differences: [] } };
        const known = [{ id: A, provider: 'claude', label: 'Main', identity: { email: 'main@example.invalid', plan: null } }];
        const draw = (live: Record<string, ClaudeAccountLive>) => { act(() => root.render(<AccountsChip view={accountsView(known, [], { claude: A }, live)[0]!} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true })} onSwitch={() => {}} />)); };
        draw({ [A]: out });
        act(() => { host.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const pane = () => document.querySelector(`[data-account="${A}"]`);
        expect(buttons(pane())).toEqual(['Sign in again']);
        // CONTROL: not known, so nothing is offered: a new folder would take its place.
        draw({});
        expect(buttons(pane())).toEqual([]);
    });
});
