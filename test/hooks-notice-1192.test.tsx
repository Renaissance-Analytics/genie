// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsActionOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { hooksNoticeWords } from '../src/core/hooks-notice.js';
import { HooksNotice } from '../src/main/hooks-notice-host.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { HooksNoticeToast } from '../src/renderer/components/HooksNoticeToast.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';

/** TYNN #1192: hooks run in Genie's sessions, and a person whose own settings switch them off is told so, once per account. */
let root = '', now = 0;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'genie-hooks-notice-')); now = 1_000_000; for (const d of ['main', 'own', 'codex']) mkdirSync(join(root, d)); });
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const settingsOf = (folder: string, value: unknown) => writeFileSync(join(root, folder, 'settings.json'), typeof value === 'string' ? value : JSON.stringify(value));

const account = (id: string, over: Partial<AccountRecord> = {}): AccountRecord => ({ id, provider: 'claude', label: 'Main', labelEdited: true, home: join(root, 'main'), legacy: false, identity: { name: null, email: 'main@example.invalid', plan: null }, createdAt: '2026-01-01T00:00:00.000Z', ...over });
function host(active = 'a_main') {
    const stored: Record<string, unknown> = {}, who = { active };
    const accounts = [account('a_main'), account('a_own', { label: 'Weekly', configDir: join(root, 'own') }), account('a_codex', { provider: 'codex', label: 'Other', configDir: join(root, 'codex') })];
    const make = () => new HooksNotice({ main: () => join(root, 'main'), accounts: () => accounts, activeId: () => who.active, setting: (k) => stored[k], save: async (k, v) => { stored[k] = v; }, now: () => now });
    return { notice: make(), again: make, who, stored };
}

describe('who is told', () => {
    it('the person whose active account’s own settings switch hooks off, in that account’s folder', () => {
        const { notice, who } = host();
        settingsOf('main', { disableAllHooks: true });
        expect(notice.view('claude')).toEqual({ id: 'a_main', account: 'Main' });
        who.active = 'a_own';
        expect(notice.view('claude')).toBeNull();
        now += 10_000;
        settingsOf('own', { disableAllHooks: true, theme: 'dark' });
        expect(notice.view('claude')).toEqual({ id: 'a_own', account: 'Weekly' });
    });
    it('nobody without the switch: no file, no switch, a switch that is off or no switch at all, a file that cannot be read', () => {
        const { notice } = host();
        expect(notice.view('claude')).toBeNull();
        for (const value of [{}, { disableAllHooks: false }, { disableAllHooks: 'true' }, { hooks: { Stop: [] } }, [true], '{"disableAllHooks":true', '']) {
            now += 10_000; settingsOf('main', value);
            expect(notice.view('claude'), JSON.stringify(value)).toBeNull();
        }
        // The control: the same host, once the switch is there.
        now += 10_000; settingsOf('main', { disableAllHooks: true });
        expect(notice.view('claude')).not.toBeNull();
    });
    it('no other provider', () => {
        settingsOf('codex', { disableAllHooks: true }); settingsOf('main', { disableAllHooks: true });
        expect(host().notice.view('claude')).not.toBeNull();
        expect(host('a_codex').notice.view('codex')).toBeNull();
        expect(host().notice.view('codex')).toBeNull();
    });
    it('once for each account: put away it stays away, also after a restart; another account is told on its own', async () => {
        const { notice, again, who } = host();
        settingsOf('main', { disableAllHooks: true }); settingsOf('own', { disableAllHooks: true });
        expect(notice.view('claude')?.id).toBe('a_main');
        await notice.dismiss('a_main');
        expect(notice.view('claude')).toBeNull();
        expect(again().view('claude')).toBeNull();
        who.active = 'a_own';
        expect(again().view('claude')?.id).toBe('a_own');
        await notice.dismiss('a_own');
        expect(again().view('claude')).toBeNull();
        who.active = 'a_main';
        expect(again().view('claude')).toBeNull();
    });
    it('an account Genie does not know is refused, and nothing is kept', async () => {
        const { notice, stored } = host();
        await expect(notice.dismiss('nobody')).rejects.toThrow('Genie does not know that account.');
        expect(stored).toEqual({});
    });
    it('the person’s settings are read, never written', async () => {
        const { notice } = host(), text = '{ "disableAllHooks": true, "env": {"A":"b"} }';
        settingsOf('main', text);
        expect(notice.view('claude')).toEqual({ id: 'a_main', account: 'Main' });
        await notice.dismiss('a_main'); notice.view('claude');
        expect(readFileSync(join(root, 'main', 'settings.json'), 'utf8')).toBe(text);
        expect(readdirSync(join(root, 'main'))).toEqual(['settings.json']);
    });
});

describe('what it says', () => {
    const words = () => { const { title, lines } = hooksNoticeWords('Weekly'); return [title, ...lines].join(' '); };
    it('what changes, what does not, and what they can do', () => {
        expect(words()).toContain('Hooks now run in Genie');
        expect(words()).toContain('Your Claude Code settings on Weekly switch hooks off. In Genie’s sessions they now run: your own, those of the plugins you have on, and those of workspaces you trust.');
        expect(words()).toContain('A workspace you have not trusted still runs none of its own.');
        expect(words()).toContain('untrust the workspace in its Settings');
    });
    it('it asks nobody to edit a file', () => {
        expect(words()).not.toMatch(/[.]json|edit|file|disableAllHooks/i);
    });
});

describe('the toast', () => {
    let place: HTMLElement, tree: Root;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.append(place); tree = createRoot(place); });
    afterEach(() => { act(() => tree.unmount()); place.remove(); });
    const press = async () => { await act(async () => { (place.querySelector('[data-action="hooks-notice-dismiss"]') as HTMLElement).click(); await Promise.resolve(); }); };
    const show = (onAct: (a: AccountsAction) => Promise<AccountsActResult>) => act(() => tree.render(<HooksNoticeToast notice={{ id: 'a_own', account: 'Weekly' }} onAct={onAct} />));

    it('draws the words, and Got it puts it away for that account', async () => {
        const onAct = vi.fn(async (_a: AccountsAction): Promise<AccountsActResult> => ({ ok: true }));
        show(onAct);
        for (const line of hooksNoticeWords('Weekly').lines) expect(place.textContent).toContain(line);
        await press();
        expect(onAct.mock.calls).toEqual([[{ kind: 'dismiss-hooks-notice', id: 'a_own' }]]);
        expect(place.querySelector('[role="alert"]')).toBeNull();
    });
    it('a refusal is said, and it can be pressed again', async () => {
        const onAct = vi.fn(async (_a: AccountsAction): Promise<AccountsActResult> => ({ ok: false, reason: 'The disk is full.' }));
        show(onAct);
        await press();
        expect(place.querySelector('[role="alert"]')?.textContent).toContain('The disk is full.');
        await press();
        expect(onAct).toHaveBeenCalledTimes(2);
    });
    it('the action is checked: an account’s id, and nothing else is kept', () => {
        expect(accountsActionOf({ kind: 'dismiss-hooks-notice', id: 'a_own', path: '/x' })).toEqual({ kind: 'dismiss-hooks-notice', id: 'a_own' });
        for (const bad of [{ kind: 'dismiss-hooks-notice' }, { kind: 'dismiss-hooks-notice', id: '' }, { kind: 'dismiss-hooks-notice', id: 4 }]) expect(accountsActionOf(bad)).toBeNull();
    });
});

describe('in the window', () => {
    const shell = (over: { route?: string; notice?: boolean; dnd?: boolean; guest?: boolean } = {}) => renderToStaticMarkup(
        <Shell route={over.route ?? 'genie://dashboard'} snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'w', path: '/w/w', agentsKnown: true }], deckItems: [] }}
            features={{ ...EMPTY_FEATURES, settings: { values: { do_not_disturb: over.dnd === true } } }}
            {...(over.guest ? { windowScope: { kind: 'workspace', workspaceId: 'w' } as never } : {})}
            servable={['dashboard', 'agent', 'settings', 'knowledge']} agentDetail={null} agentResolved selectedRowId={null} chatThread={null} pinned={null}
            onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}}
            onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}}
            accounts={{ providers: [{ provider: 'claude', accounts: [], ...(over.notice === false ? {} : { hooksNotice: { id: 'a_own', account: 'Weekly' } }) }], offers: [] }}
            onAccountsAct={async () => ({ ok: true })} now={0} />,
    );
    const drawn = (html: string) => html.split('data-hooks-notice="a_own"').length - 1;
    it('it is in the toast column once, whatever page is open', () => {
        for (const route of ['genie://dashboard', 'genie://settings', 'genie://knowledge']) {
            const html = shell({ route });
            expect(drawn(html), route).toBe(1);
            expect(html.indexOf('data-toast-column'), route).toBeLessThan(html.indexOf('data-hooks-notice'));
        }
    });
    it('not without a notice, not under Do Not Disturb, and not in a window shared with someone else', () => {
        expect([shell({ notice: false }), shell({ dnd: true }), shell({ guest: true })].map(drawn)).toEqual([0, 0, 0]);
    });
});
