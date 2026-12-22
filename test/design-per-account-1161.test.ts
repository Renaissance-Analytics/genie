import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { DesignAuthBook, type DesignAuthEvent } from '../src/core/design-auth.js';
import { DESIGN_LOGIN } from '../src/core/design-login.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { LoginHost } from '../src/main/login-host.js';
import { SessionHost } from '../src/main/session-host.js';

/**
 * THE DESIGN LINE IS THE ACTIVE ACCOUNT'S (Tynn #1161, third criterion: "The state shown is the active account's, and changes
 * with a switch"). Genie kept one state for the whole machine, so after a switch "Authorized" stood beside an account that
 * never authorized anything. And a Design sign-in window runs Claude Code in its account's folder, which "Sign out and
 * remove" could take from under it. Fixtures name no person.
 */
const claude = (c: string, label: string): AccountRecord => ({
    id: `account_${c.repeat(32)}`, provider: 'claude', label, labelEdited: true, home: '/h/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: `/g/accounts/claude/${c}`, method: 'subscription',
});
const WORK = claude('1', 'Work');
const LAB = claude('2', 'Lab');
const REFUSED: DesignAuthEvent = { kind: 'refused', operation: 'DesignSync' };
const ENDED: DesignAuthEvent = { kind: 'login-ended' };
const DONE: DesignAuthEvent = { kind: 'tool-completed', operation: 'DesignSync' };

const roots: string[] = [];
const hosts: SessionHost[] = [];
afterEach(async () => {
    for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'genie-design-per-account-')); roots.push(d); return d; };

/** A book in which Work was refused, signed in and then did what it was refused: Authorized. */
function workAuthorized(saved: { now?: unknown } = {}) {
    const book = new DesignAuthBook(() => saved.now, (all) => { saved.now = JSON.parse(JSON.stringify(all)); });
    for (const event of [REFUSED, ENDED, DONE]) book.apply(event, WORK.id);
    return book;
}

describe('the state is kept per account', () => {
    it('switching to an account that never authorized: Not checked yet, never the other one\'s Authorized', () => {
        const book = workAuthorized();
        let active = WORK;
        expect(book.view(active.id).words).toBe('Authorized');
        active = LAB;
        expect(book.view(active.id)).toEqual({ state: 'unknown', authorized: false, words: 'Not checked yet' });
        active = WORK;
        expect(book.view(active.id).words).toBe('Authorized');
    });

    it('a refusal on one account takes nothing from the other', () => {
        const book = workAuthorized();
        book.apply(REFUSED, LAB.id);
        expect(book.view(LAB.id).words).toBe('Not authorized');
        expect(book.view(WORK.id).words).toBe('Authorized');
    });

    it('a call that succeeds on one account is no evidence for another that waits for the same call', () => {
        const book = workAuthorized();
        book.apply(REFUSED, LAB.id);
        book.apply(DONE, WORK.id);
        expect(book.view(LAB.id).authorized).toBe(false);
        expect(book.view(WORK.id).authorized).toBe(true);
    });

    it('each account\'s own state is read back after a restart', () => {
        const saved: { now?: unknown } = {};
        workAuthorized(saved).apply(REFUSED, LAB.id);
        const again = new DesignAuthBook(() => saved.now, () => {});
        expect(again.view(WORK.id).state).toBe('authorized');
        expect(again.view(LAB.id).state).toBe('needed');
    });

    it('the one state an older Genie saved says whose it was nowhere, so no account gets it', () => {
        const book = new DesignAuthBook(() => ({ state: 'authorized', operation: 'DesignSync' }), () => {});
        expect(book.view(WORK.id).state).toBe('unknown');
    });

    it('an account that is gone leaves nothing behind, on disk either', () => {
        const saved: { now?: unknown } = {};
        const book = workAuthorized(saved);
        book.forget(WORK.id);
        expect(book.view(WORK.id).state).toBe('unknown');
        expect(JSON.stringify(saved.now)).not.toContain(WORK.id);
    });
});

describe('whose event it is', () => {
    it('an agent still at work on the old account after a switch reports for the old one', async () => {
        const dir = tempDir();
        let active = WORK;
        let events: DriverEvents = {};
        const heard: unknown[][] = [];
        const host = new SessionHost({
            userData: dir, stopGraceMs: 0, activeAccount: () => active, threadInAccount: () => 'present',
            processTree: { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) },
            driverFor: () => (o) => {
                events = o.events;
                let running = false;
                const driver: SessionDriver = { start: () => { running = true; }, prompt: () => {}, cancel: () => Promise.resolve(), kill: () => { running = false; }, get running() { return running; }, get cliSessionId() { return null; } };
                return driver;
            },
            onDesignAuth: (...args: unknown[]) => { heard.push(args); },
        });
        hosts.push(host);
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' });
        expect(host.start(record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(events.onUpdate).toBeDefined());
        host.prompt(record.id, 'work', 'you');
        active = LAB;
        host.accountChanged('claude');
        events.onUpdate!({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'DesignSync', status: 'pending' });
        events.onUpdate!({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'failed', rawOutput: 'DesignSync needs design-system authorization, and /design-login cannot run in this non-interactive session.' });
        await vi.waitFor(() => expect(heard).toHaveLength(1));
        expect(heard[0]).toEqual([record.id, { kind: 'refused', operation: 'DesignSync' }, WORK.id]);
    });

    it('a Design sign-in window that ends after a switch ends for the account it opened as', () => {
        const w = logins();
        w.host.start(DESIGN_LOGIN);
        w.active = LAB;
        w.exit('t1');
        expect(w.ended).toEqual([WORK.id]);
    });
});

/** The sign-in windows, with stand-in terminals. */
function logins() {
    const scratch = tempDir();
    let exit: (id: string, code: number) => void = () => {};
    let opened = 0;
    const w = { active: WORK, ended: [] as unknown[], exit: (id: string) => exit(id, 0), host: null as unknown as LoginHost };
    w.host = new LoginHost({
        terminals: { open: () => ({ id: `t${++opened}`, pid: 1, shell: 'sh' }), close: () => true, onExit: (l: typeof exit) => { exit = l; return () => {}; } } as never,
        scratch: () => scratch, accountFor: () => w.active, openWindow: () => {}, runStatus: async () => 0, onSignedIn: () => {},
        onDesignLoginEnded: (...args: unknown[]) => { w.ended.push(args[0]); },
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
    it('the snapshot shows the active account\'s state, each event goes to its own account, and a removed account\'s goes', () => {
        expect(host).toContain("design: designAuthNow?.view(accounts.activeFor('claude').id)");
        expect(host).toContain('onDesignAuth: (_agentId, event, accountId) => designAuth.apply(event, accountId)');
        expect(host).toMatch(/onDesignLoginEnded: \(accountId\) => \{ designAuth\.apply\(\{ kind: 'login-ended' \}, accountId/);
        expect(host.match(/designAuthNow\?\.forget\(/g)).toHaveLength(2);
    });
    it('an open Design window counts as using its folder', () => {
        expect(host).toContain('designSignInsIn: (configDir) => logins?.openIn(configDir) ?? 0,');
    });
});
