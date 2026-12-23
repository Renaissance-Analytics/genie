import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountSwitchOutcomeOf, accountSwitchSignal, accountSwitchToast, accountSwitchWords, switchOutcome } from '../src/core/account-switch.js';
import { LoginHost } from '../src/main/login-host.js';

/**
 * ACCOUNTS S9 (Tynn #482): THE GUIDED SWITCH, on the same-home model (Tynn #753). One click opens the provider's own login in
 * its one home, with the steps. When that terminal ends (or its window is closed: the steps say to close it) Genie asks the
 * provider's status and reads who is signed in. Success says which account is active now; a sign-in that did not finish, or
 * the same account still signed in, leaves the active account as it was and offers Retry. No agent is stopped, started again
 * or messaged. Fixtures name no person.
 */
const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8').replace(/\r\n/g, '\n');
const WORK = { id: `account_${'a'.repeat(32)}`, label: 'Work Max' };
const HOME = { id: `account_${'b'.repeat(32)}`, label: 'ada@example.invalid' };

describe('S9: what a finished switch says', () => {
    // Measured in GREEN 1116-161825-6a677f (tsc TS2783): `{ kind: 'account-switch', ...outcome }` let the outcome's own `kind`
    // overwrite the signal's, so main's `signal.kind === 'account-switch'` never matched and no window heard a switch.
    it('the signal to the windows keeps its own kind and carries the outcome whole, for every outcome', () => {
        for (const o of [
            switchOutcome({ provider: 'claude', before: WORK, after: HOME, signedIn: true }),
            switchOutcome({ provider: 'claude', before: WORK, after: WORK, signedIn: true }),
            switchOutcome({ provider: 'codex', before: WORK, after: WORK, signedIn: false }),
        ]) {
            const signal = accountSwitchSignal(o);
            expect(signal.kind).toBe('account-switch');
            expect(accountSwitchOutcomeOf(JSON.parse(JSON.stringify(signal)).outcome)).toEqual(o);
        }
    });
    it('another account read afterwards = switched: it names the account now active, and the agents keep going', () => {
        const o = switchOutcome({ provider: 'claude', before: WORK, after: HOME, signedIn: true });
        expect(o).toEqual({ kind: 'switched', provider: 'claude', accountId: HOME.id, label: HOME.label, fromAccountId: WORK.id, fromLabel: WORK.label });
        const words = accountSwitchWords(o);
        expect(words.title).toContain(HOME.label);
        expect(words.body).toMatch(/agents keep going/i);
        expect(words.retry).toBe(false);
    });
    it('the same account still signed in = unchanged: it says so, and offers Retry', () => {
        const o = switchOutcome({ provider: 'claude', before: WORK, after: WORK, signedIn: true });
        expect(o).toEqual({ kind: 'unchanged', provider: 'claude', accountId: WORK.id, label: WORK.label });
        const words = accountSwitchWords(o);
        expect(words.title).toContain(WORK.label);
        expect(words.retry).toBe(true);
    });
    it('not signed in afterwards = signed out: the active account is still the one before, and Retry is offered', () => {
        const o = switchOutcome({ provider: 'codex', before: WORK, after: WORK, signedIn: false });
        expect(o).toEqual({ kind: 'signed-out', provider: 'codex', accountId: WORK.id, label: WORK.label });
        const words = accountSwitchWords(o);
        expect(words.title).toMatch(/Codex/);
        expect(words.body).toContain(WORK.label);
        expect(words.retry).toBe(true);
    });
    it('the toast a window shows: Retry runs the switch again for that provider; a switched one has no button', () => {
        const again = vi.fn();
        const failed = accountSwitchToast(switchOutcome({ provider: 'claude', before: WORK, after: WORK, signedIn: false }), again);
        expect(failed.action?.label).toBe('Retry');
        failed.action!.run();
        expect(again).toHaveBeenCalledWith('claude');
        expect(accountSwitchToast(switchOutcome({ provider: 'claude', before: WORK, after: HOME, signedIn: true }), again).action).toBeUndefined();
    });
});

describe('S9: a sign-in in a terminal that is put away', () => {
    const roots: string[] = [];
    afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });
    function fakes(statusExit = 0) {
        const scratch = mkdtempSync(join(tmpdir(), 'genie-switch-482-'));
        roots.push(scratch);
        const closed: string[] = [];
        const statuses: string[] = [];
        const signedIn: string[] = [];
        let n = 0;
        const host = new LoginHost({ scratch: () => scratch, openWindow: () => {},
            terminals: { open: () => ({ id: `t${++n}`, pid: 1, shell: 'sh' }), close: (id: string) => { closed.push(id); return true; }, onExit: () => () => {} } as never,
            runStatus: async (command) => { statuses.push(command); return statusExit; }, onSignedIn: (provider) => { signedIn.push(provider); } });
        return { host, closed, statuses, signedIn };
    }
    it('cancelling one asks no status and signs nobody in', async () => {
        const f = fakes(0);
        f.host.start('codex');
        f.host.cancel('t1');
        await new Promise((r) => setTimeout(r, 10));
        expect(f.statuses).toEqual([]);
        expect(f.signedIn).toEqual([]);
        expect(f.closed).toEqual(['t1']);
    });
});

describe('S9: one click from a window, and the outcome back to it', () => {
    it('main hands an outcome to every window; genie-host makes none (Tynn #1190)', () => {
        const main = source('src/main/main.ts');
        expect(main).not.toContain("'genie:account-switch'");
        expect(source('src/main/genie-host.ts')).not.toMatch(/AccountSwitchFlow|accountSwitchSignal/);
        expect(main).toMatch(/signal\.kind === 'account-switch'\) broadcast\('genie:action', \{ agentId: null, kind: 'account-switch', outcome: \(raw as \{ outcome\?: unknown \}\)\.outcome \}\)/);
        expect(source('src/renderer/remote-bridge.ts')).toMatch(/switchAccount: \(provider, choose\) => answer<SignInResult>\('accounts\.switch', provider, choose \?\? null\)/);
    });
    it('the window shows the outcome with accountSwitchToast, Retry calling the bridge\'s switch', () => {
        expect(source('src/renderer/App.tsx')).toMatch(/accountSwitchToast\([^)]*\(provider\) => \{ void resolvedBridge\?\.switchAccount\?\.\(provider\)/);
    });
});
