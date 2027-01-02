// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { syncWords, type AgentSyncView, type SyncAnswer } from '../src/core/agent-sync-state.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import * as doors from '../src/renderer/share-door.js';

/**
 * HOW AN AGENT'S SETTINGS STAND WITH TYNN, ON ITS PAGE (Tynn #1005): one small mark in the bar, and lines under it only where the
 * person has something to choose or to know.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let place: HTMLDivElement;
let root: Root;
let n = 0;
registerAppIcons();
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; n += 1; place = document.createElement('div'); document.body.appendChild(place); root = createRoot(place); });
afterEach(() => { act(() => root.unmount()); place.remove(); });
const flush = () => new Promise((r) => setTimeout(r, 0));
const parts = async () => { const path: string = '../src/renderer/components/TynnSync.js'; return (await import(path)) as any; };
const all = (sel: string) => [...place.querySelectorAll<HTMLElement>(sel)];
const text = () => place.textContent ?? '';
type Settle = (choice: string, key: string | null, seen: string) => Promise<SyncAnswer>;
async function draw(sync: AgentSyncView | undefined, onSettle?: Settle, look: string | null = null) {
    const { TynnSyncStrip } = await parts();
    act(() => root.render(<OnlyLookProvider reason={look}><TynnSyncStrip agentId={`agent_${n}`} sync={sync} onSettle={onSettle} /></OnlyLookProvider>));
}
const clash: AgentSyncView = { state: 'clash', lines: [{ key: 'model', label: 'Model', here: 'opus', tynn: 'sonnet' }, { key: 'access_scope', label: 'Who it may reach', here: 'this workspace', tynn: 'every workspace' }] };
const button = (what: string, i = 0) => all(`[data-action="${what}"]`)[i] as HTMLButtonElement;

describe('the mark', () => {
    const mark = async (state: string) => { const { TynnSyncMark } = await parts(); act(() => root.render(<TynnSyncMark sync={{ state }} />)); return all('[data-tynn-sync]')[0]!; };
    it('synced is an icon alone, named for a screen reader', async () => {
        const at = await mark('synced');
        expect(at.dataset.tynnSync).toBe('synced');
        expect(at.textContent).toBe('');
        expect(at.getAttribute('aria-label')).toMatch(/Tynn has/);
        expect(at.querySelector('svg')).not.toBeNull();
    });
    it.each([
        ['waiting', /Waiting for Tynn/], ['clash', /Differs from Tynn/], ['refused', /stays here/i], ['not-allowed', /Not changed in Tynn/], ['archived', /Archived in Tynn/],
        ['gone', /Not in Tynn/], ['other-account', /other Tynn account/i], ['unreadable', /unreadable/i],
    ])('%s says so in a few words, and all of it on hover', async (state, words) => {
        const at = await mark(state);
        expect(at.textContent).toMatch(words);
        expect(at.textContent!.length).toBeLessThan(30);
        expect(at.querySelector('svg'), 'its icon is one of the app’s').not.toBeNull();
        expect(at.getAttribute('aria-label')!.length).toBeGreaterThan(at.textContent!.length);
    });
    it('nothing is drawn when there is nothing to say', async () => {
        const { TynnSyncMark } = await parts();
        act(() => root.render(<TynnSyncMark sync={undefined} />));
        expect(place.childElementCount).toBe(0);
    });
});

describe('the lines', () => {
    it('not-allowed says what is true of both: Tynn answers alike for no such project and for one whose agents this account may not change', () => {
        expect(syncWords('not-allowed').long).toMatch(/no such project for the account signed in here, or that account may not change its agents/);
    });
    it.each(['synced', 'waiting', 'archived', 'not-allowed', 'gone', 'other-account'] as const)('%s has none: the mark says it', async (state) => {
        await draw({ state }, async () => ({ ok: true }));
        expect(text()).toBe('');
    });
    it('two values that differ: one line per setting, both values, and one button for each', async () => {
        await draw(clash, async () => ({ ok: true }));
        expect(all('[data-sync-line]').map((l) => l.dataset.syncLine)).toEqual(['model', 'access_scope']);
        expect(all('[data-sync-line]')[1]!.textContent).toMatch(/Who it may reach.*this workspace.*every workspace/);
        expect(all('button').map((b) => b.textContent)).toEqual(['Use mine', 'Use Tynn’s', 'Use mine', 'Use Tynn’s']);
    });
    it('a press hands on what was shown, works at once, and holds the other choice of that line alone', async () => {
        const asked: unknown[] = []; let answer: (a: SyncAnswer) => void = () => {};
        await draw(clash, (...a) => { asked.push(a); return new Promise((ok) => { answer = ok; }); });
        await act(async () => { button('sync-tynn', 1).click(); });
        expect(asked).toEqual([['tynn', 'access_scope', 'every workspace']]);
        expect(button('sync-tynn', 1).getAttribute('aria-busy')).toBe('true');
        expect(button('sync-mine', 1).disabled).toBe(true);
        expect(button('sync-mine', 0).disabled).toBe(false);
        await act(async () => { answer({ ok: true }); await flush(); });
        expect(button('sync-mine', 1).disabled).toBe(false);
    });
    it('a refusal is said at its button', async () => {
        await draw(clash, async () => ({ ok: false, reason: 'Codex is not installed on this machine' }));
        await act(async () => { button('sync-tynn').click(); await flush(); });
        expect(document.querySelector('[data-action-refused]')!.textContent).toContain('Codex is not installed on this machine');
    });
    it('a narrower value already in force is said, so nobody thinks it waits', async () => {
        await draw({ state: 'clash', lines: [{ key: 'auto_approve', label: 'Approves by itself', here: 'yes', tynn: 'no', applied: true }] }, async () => ({ ok: true }));
        expect(text()).toMatch(/in use now/);
    });
    it('a setting Tynn has none of, and that cannot be empty here: why, in place of a button that cannot work', async () => {
        await draw({ state: 'clash', lines: [{ key: 'purpose', label: 'Purpose', here: 'Draws the maps.', tynn: 'not set', tynnEmpty: true } as never] }, async () => ({ ok: true }));
        expect(all('button').map((b) => b.textContent)).toEqual(['Use mine']);
        expect(text()).toContain('It cannot be empty here.');
    });
    it('a setting that stays here is named with why, and has no button', async () => {
        await draw({ state: 'refused', refused: [{ key: 'purpose', label: 'What it is for', why: 'it holds a key' }] }, async () => ({ ok: true }));
        expect(text()).toMatch(/What it is for.*it holds a key/);
        expect(all('button')).toHaveLength(0);
    });
    it('a list Genie cannot read: one button, which begins a new one', async () => {
        const asked: unknown[] = [];
        await draw({ state: 'unreadable' }, async (...a) => { asked.push(a); return { ok: true }; });
        expect(all('button').map((b) => b.textContent)).toEqual(['Start a new list']);
        await act(async () => { button('sync-anew').click(); await flush(); });
        expect(asked).toEqual([['anew', null, '']]);
    });
    it('who may only look, and a window without the door, read the lines and have no buttons', async () => {
        await draw(clash, async () => ({ ok: true }), 'You may only look');
        expect([all('[data-sync-line]').length, all('button').length]).toEqual([2, 0]);
        await draw(clash);
        expect([all('[data-sync-line]').length, all('button').length]).toEqual([2, 0]);
    });
});

describe('a window that may answer what came from elsewhere, and not choose between here and Tynn (Tynn #1832)', () => {
    it('has the buttons of the one and reads the other', async () => {
        const { TynnSyncStrip } = await parts(), did: string[] = [];
        const sync = { ...clash, waits: [{ token: 't1', by: 'Wren', at: null, words: 'may use the browser' }] } as unknown as AgentSyncView;
        act(() => root.render(<TynnSyncStrip agentId={`agent_${n}`} sync={sync} onDecide={async (choice: string) => { did.push(choice); return { ok: true }; }} />));
        expect(all('[data-sync-line]')).toHaveLength(2);
        expect(all('button').map((b) => b.dataset.action)).toEqual(['sync-allow', 'sync-keep']);
        await act(async () => { button('sync-keep').click(); await flush(); });
        expect(did).toEqual(['keep']);
    });
    it('a list that cannot be read is begun again only by who may choose', async () => {
        const { TynnSyncStrip } = await parts();
        act(() => root.render(<TynnSyncStrip agentId={`agent_${n}`} sync={{ state: 'unreadable' }} onDecide={async () => ({ ok: true })} />));
        expect([text().length > 0, all('button').length]).toEqual([true, 0]);
    });
    it('says once whose it is to choose, where there is something to choose', async () => {
        const { TynnSyncStrip } = await parts(), ONLY = 'Only the owner of this computer can change this.';
        const draw = (sync: unknown, ownersOnly: boolean) => act(() => root.render(<TynnSyncStrip agentId={`agent_${n}`} sync={sync as AgentSyncView} {...({ ownersOnly } as object)} onDecide={async () => ({ ok: true })} />));
        for (const sync of [clash, { state: 'unreadable' }]) {
            draw(sync, true);
            expect(text().split(ONLY)).toHaveLength(2);
            draw(sync, false);
            expect(text(), 'CONTROL').not.toContain(ONLY);
        }
        draw({ state: 'synced', waits: [{ token: 't1', by: 'Wren', at: null, words: 'may use the browser' }] }, true);
        expect(text()).not.toContain(ONLY);
    });
});

describe('the door of a window', () => {
    const door = (state: unknown, settle?: unknown) => (doors as any).settleSyncDoor(state, settle, 'agent_a');
    it('another’s: its owner chooses between here and Tynn; whoever has full control of it answers what came from elsewhere (Tynn #1832)', () => {
        const settle = async () => ({ ok: true }), decide = (state: unknown) => (doors as any).decideSyncDoor(state, settle, 'agent_a');
        const whole = { connected: true, isOwner: false, workspaceId: null }, owner = { ...whole, isOwner: true };
        for (const [who, state, chooses, answers] of [
            ['here', null, true, true], ['the owner', owner, true, true], ['full control', whole, false, true],
            ['the owner on View', { ...owner, viewOnly: true }, false, false], ['one workspace', { ...whole, workspaceId: 'w' }, false, false],
        ] as const) expect([door(state, settle) !== undefined, decide(state) !== undefined], who).toEqual([chooses, answers]);
    });
    it('this machine’s, and another’s only with full control of it', async () => {
        const asked: unknown[] = [], settle = async (...a: unknown[]) => { asked.push(a); return { ok: true }; };
        await door(null, settle)('mine', 'model', 'opus');
        expect(asked).toEqual([['agent_a', 'mine', 'model', 'opus']]);
        expect(door({ connected: true, isOwner: false, role: 'viewer' }, settle)).toBeUndefined();
        expect(door(null, undefined)).toBeUndefined();
    });
    it('the pages have the mark, the lines and the door', () => {
        const src = (path: string) => readFileSync(join(__dirname, '..', 'src', 'renderer', path), 'utf8');
        expect(src('Shell.tsx')).toContain('tynnSync={agentDetail.tynnSync}');
        expect(src('App.tsx').match(/settleSyncDoor\(remote\.state/g)).toHaveLength(2);
        expect(src('App.tsx').split('decideSyncDoor(remote.state')).toHaveLength(3);
        for (const page of ['components/AgentView.tsx', 'components/MobileShell.tsx']) expect(src(page)).toMatch(/<TynnSyncStrip .*onDecide=/);
        for (const page of ['components/AgentView.tsx', 'components/MobileShell.tsx']) expect(src(page)).toContain('<TynnSyncStrip');
        // The phone has the mark in its head; the agent's page says it in its ⋯ menu, with a dot on the button (Tynn #1664).
        expect(src('components/MobileShell.tsx')).toContain('<TynnSyncMark');
        expect(src('components/AgentView.tsx')).toContain('<TynnSyncLine');
    });
});
