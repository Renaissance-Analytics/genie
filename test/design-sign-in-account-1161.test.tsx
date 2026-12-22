import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { accountsView } from '../src/core/accounts-view.js';
import { addressOf, routeOfAddress } from '../src/core/address.js';
import { DESIGN_AUTH_UNKNOWN, designAuthView } from '../src/core/design-auth.js';
import { DESIGN_LOGIN } from '../src/core/design-login.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import { hostSignIns } from '../src/main/host-sign-ins.js';
import { LoginHost } from '../src/main/login-host.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { TakeOverWindow } from '../src/renderer/components/TakeOverWindow.js';

/**
 * DESIGN SIGN-IN OPENS AS THE ACTIVE CLAUDE ACCOUNT, AND SAYS WHICH (Tynn #1161). Agents run in the active account's own folder
 * (CLAUDE_CONFIG_DIR, Tynn #1011), but the Design sign-in opened Claude Code in the default home: another account, or none,
 * and the window named nobody. Whether Claude Design keeps its authorization per folder or per machine is not measured, and
 * nothing here says it is. Fixtures name no person.
 */
const claude = (c: string, label: string, configDir?: string) => ({ id: `account_${c.repeat(32)}`, provider: 'claude' as const, label, home: '/h/.claude', legacy: configDir === undefined, ...(configDir ? { configDir } : {}) });
const WORK = claude('a', 'Work', '/g/accounts/work');
const LAB = claude('b', 'Lab & Co', '/g/accounts/lab');
const HOME = claude('c', 'Home');

const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

function world(first: ReturnType<typeof claude> = WORK, busy: string[] = []) {
    const scratch = mkdtempSync(join(tmpdir(), 'genie-design-1161-'));
    roots.push(scratch);
    const w = { active: first, opened: [] as Array<{ command?: string; env?: Record<string, string> }>, windows: [] as string[], closed: [] as string[], scratch, host: null as unknown as LoginHost };
    w.host = new LoginHost({
        terminals: {
            open: (o: { command?: string; env?: Record<string, string> }) => { w.opened.push(o); return { id: `t${w.opened.length}`, pid: 1, shell: 'sh' }; },
            close: (id: string) => { w.closed.push(id); return true; }, onExit: () => () => {},
        } as never,
        scratch: () => scratch, accountFor: () => w.active, openWindow: (route) => { w.windows.push(route); },
        runStatus: async () => 0, onSignedIn: () => {}, folderBusy: (dir) => busy.includes(dir),
    });
    return w;
}

describe('Design sign-in runs in the active Claude account\'s own folder', () => {
    it('opens Claude Code there, and its window names the account', () => {
        const w = world();
        expect(w.host.start(DESIGN_LOGIN)).toEqual({ ok: true, terminalId: 't1', account: 'Work' });
        expect(w.opened[0]).toMatchObject({ command: 'claude', env: { CLAUDE_CONFIG_DIR: '/g/accounts/work' } });
        expect(parseRoute(w.windows[0]!)).toMatchObject({ surface: 'takeover', terminalId: 't1', login: DESIGN_LOGIN, account: 'Work' });
    });

    it('CONTROL: an account in the default home sets no folder, as its agents\' launches do, and is named', () => {
        const w = world(HOME);
        expect(w.host.start(DESIGN_LOGIN)).toMatchObject({ ok: true, account: 'Home' });
        expect(w.opened[0]!.env).toBeUndefined();
    });

    it('a second click joins the same account\'s window; after a switch it opens for the account active now', () => {
        const w = world();
        w.host.start(DESIGN_LOGIN);
        w.host.start(DESIGN_LOGIN);
        expect(w.opened).toHaveLength(1);
        w.active = LAB;
        expect(w.host.start(DESIGN_LOGIN)).toEqual({ ok: true, terminalId: 't2', account: 'Lab & Co' });
        expect(w.opened[1]!.env).toEqual({ CLAUDE_CONFIG_DIR: '/g/accounts/lab' });
        // Each is its own: closing the first ends only the first.
        w.host.cancel('t1');
        expect(w.closed).toEqual(['t1']);
        expect(readdirSync(w.scratch)).toHaveLength(1);
    });

    it('refused while that account is being signed in: two Claude Codes never sign in to one folder', () => {
        const w = world(WORK, ['/g/accounts/work']);
        expect(w.host.start(DESIGN_LOGIN)).toEqual({ ok: false, reason: 'Work is being signed in right now. Finish or cancel that first.' });
        expect(w.opened).toEqual([]);
        expect(readdirSync(w.scratch)).toEqual([]);
    });
});

describe('the account is named where the person looks', () => {
    it('the route genie-host answers with carries it, and survives the address bar', async () => {
        const w = world(LAB);
        const signIns = hostSignIns({ login: (p) => w.host.start(p), switchLogin: () => ({ ok: false, reason: '' }), providerOf: () => null, cancel: () => {}, openWindow: () => true });
        const answer = await signIns.design();
        expect(answer).toMatchObject({ ok: true, terminalId: 't1' });
        const route = (answer as { route: string }).route;
        expect(parseRoute(route)).toMatchObject({ login: DESIGN_LOGIN, account: 'Lab & Co' });
        expect(parseRoute(formatRoute(parseRoute(route)))).toMatchObject({ account: 'Lab & Co' });
        const ctx = { workstation: 'station', workspaces: [], agents: [] } as never;
        expect(parseRoute(routeOfAddress(addressOf(route, ctx), ctx)!)).toMatchObject({ account: 'Lab & Co' });
    });

    it('the window says which account Claude Code opened as', () => {
        const html = renderToStaticMarkup(<TakeOverWindow terminalId="t1" terminals={NO_TERMINALS} login={DESIGN_LOGIN} account="Work" />);
        expect(html).toMatch(/data-design-account="Work"/);
        expect(html).toContain('with your active Claude account, ');
    });

    it('CONTROL: a host that names none: the steps as before, nobody named', () => {
        const html = renderToStaticMarkup(<TakeOverWindow terminalId="t1" terminals={NO_TERMINALS} login={DESIGN_LOGIN} />);
        expect(html).toContain('/design-login');
        expect(html).not.toContain('data-design-account');
    });

    it('the Design row, before the click, says which account it opens with', () => {
        const id = WORK.id;
        const snapshot = { providers: accountsView([{ id, provider: 'claude', label: 'Work', identity: { email: null, plan: null }, configDir: '/g/accounts/work' }], [], { claude: id }), offers: [], design: designAuthView(DESIGN_AUTH_UNKNOWN) };
        const html = renderToStaticMarkup(<AccountsSettings snapshot={snapshot} offerWindows="both" onSetOfferWindows={() => {}} now={0} />);
        expect(html).toMatch(/data-design-account="Work"[^>]*>Opens with Work</);
    });
});
