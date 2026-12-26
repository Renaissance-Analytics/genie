import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { DESIGN_LOGIN } from '../src/core/design-login.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { LoginHost } from '../src/main/login-host.js';

/**
 * A DESIGN SIGN-IN WINDOW KEEPS ITS ACCOUNT'S FOLDER (Tynn #1161). It runs Claude Code in the folder of the account it opened as,
 * which "Sign out and remove" could take from under it. An agent's own notice opens it (#1081); the Accounts popover and Settings
 * no longer do (Tynn #1333). Fixtures name no person.
 */
const claude = (c: string, label: string): AccountRecord => ({
    id: `account_${c.repeat(32)}`, provider: 'claude', label, labelEdited: true, home: '/h/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: `/g/accounts/claude/${c}`, method: 'subscription',
});
const WORK = claude('1', 'Work');
const LAB = claude('2', 'Lab');

const roots: string[] = [];
afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'genie-design-per-account-')); roots.push(d); return d; };

/** The sign-in windows, with stand-in terminals. */
function logins() {
    const scratch = tempDir();
    let opened = 0;
    const w = { active: WORK, host: null as unknown as LoginHost };
    w.host = new LoginHost({
        terminals: { open: () => ({ id: `t${++opened}`, pid: 1, shell: 'sh' }), close: () => true, onExit: () => () => {} } as never,
        scratch: () => scratch, accountFor: () => w.active, openWindow: () => {}, runStatus: async () => 0, onSignedIn: () => {},
    });
    return w;
}

describe('an open Design sign-in window keeps its account\'s folder', () => {
    function removal() {
        const w = logins();
        const calls: string[] = [];
        const book = new Map([[WORK.id, WORK], [LAB.id, LAB]]);
        const ports: Partial<ClaudeSignInPorts> = {
            get: (id) => book.get(id) ?? null, activeId: () => w.active.id, platform: 'linux', inUse: () => 0,
            designSignInsIn: (dir: string) => w.host.openIn(dir),
            logout: async (dir) => { calls.push(`logout ${dir}`); }, describe: async () => ({ signedIn: false }),
            removeDir: (dir) => { calls.push(`remove ${dir}`); return { ok: true }; },
            forget: async (id) => { book.delete(id); }, changed: () => {}, tell: () => {},
        };
        return { w, calls, book, ports, signIns: new ClaudeSignIns(ports as ClaudeSignInPorts) };
    }

    it('Sign out and remove is refused in words, and nothing runs; once the window is closed it goes through', async () => {
        const r = removal();
        r.w.host.start(DESIGN_LOGIN);
        r.w.active = LAB;
        expect(await r.signIns.signOut(WORK.id)).toEqual({ ok: false, reason: 'A Design sign-in window is open on this account. Close it first.' });
        expect(r.calls).toEqual([]);
        expect(r.book.has(WORK.id)).toBe(true);
        r.w.host.cancel('t1');
        expect(await r.signIns.signOut(WORK.id)).toEqual({ ok: true });
        expect(r.calls).toEqual([`logout ${WORK.configDir}`, `remove ${WORK.configDir}`]);
    });

    it('one opened while the sign-out was running keeps the folder too', async () => {
        const r = removal();
        const signIns = new ClaudeSignIns({ ...(r.ports as ClaudeSignInPorts), logout: async () => { r.w.active = WORK; r.w.host.start(DESIGN_LOGIN); r.w.active = LAB; } });
        r.w.active = LAB;
        expect(await signIns.signOut(WORK.id)).toEqual({ ok: false, reason: 'A Design sign-in window is open on this account. Close it first.' });
        expect(r.calls).toEqual([]);
    });

    it('CONTROL: a Design window open on another account does not hold this one', async () => {
        const r = removal();
        r.w.active = LAB;
        r.w.host.start(DESIGN_LOGIN);
        expect(await r.signIns.signOut(WORK.id)).toEqual({ ok: true });
    });
});

describe('genie-host wires it', () => {
    const host = readFileSync(join(__dirname, '..', 'src/main/genie-host.ts'), 'utf8').replace(/\r\n/g, '\n');
    it('an open Design window counts as using its folder', () => {
        expect(host).toContain('designSignInsIn: (configDir) => logins?.openIn(configDir) ?? 0,');
    });
});
