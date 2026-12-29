// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspacePress } from '../src/core/feature-press.js';
import { charterLines, rulesFor, workflowLines, type CouncilAction, type CouncilCard } from '../src/core/council-page.js';
import type { CouncilSettings } from '../src/core/council-settings.js';
import type { TabsState } from '../src/core/workspace-tabs.js';
import { AppInboxCard, type AppInboxCardProps } from '../src/renderer/components/AppInboxCard.js';
import { AppWakeCapControl } from '../src/renderer/components/AppWakeCapControl.js';
import { CouncilSettingsPage } from '../src/renderer/components/CouncilSettings.js';
import { DesignedTab } from '../src/renderer/components/DesignedTab.js';
import { AddProcessButton } from '../src/renderer/components/FeatureSurfaces.js';
import { GenieBrowserChrome, type GenieBrowserChromeProps } from '../src/renderer/components/GenieBrowserChrome.js';
import { RepoChangesPanel } from '../src/renderer/components/RepoChangesPanel.js';
import { Editable } from '../src/renderer/components/TynnHomePanel.js';
import { AddRepoForm } from '../src/renderer/components/Workspace.js';

/**
 * WHAT THE PERSON TYPED STAYS (Tynn #1287): a field that is typed in is not drawn anew when the host says something newer, and a
 * form lets go of its words only once the host said yes. A no is said beside it.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); document.body.innerHTML = ''; });
const draw = (what: React.ReactNode) => act(async () => { root.render(what); });
const at = <T extends HTMLElement = HTMLInputElement>(selector: string): T => { const e = document.querySelector<T>(selector); if (!e) throw new Error(`${selector} is not there: ${document.body.textContent}`); return e; };
const has = (selector: string) => document.querySelector(selector) !== null;
const type = (selector: string, text: string) => act(async () => {
    const e = at(selector);
    e.focus();
    Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(e, text);
    e.dispatchEvent(new Event('input', { bubbles: true }));
});
const send = (selector: string) => act(async () => { at(selector).closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
const press = (selector: string) => act(async () => { at(selector).click(); });
const key = (selector: string, name: string) => act(async () => { at(selector).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })); });
const said = () => document.querySelector('[data-form-refused]')?.textContent ?? null;
function gate() { let settle: (v: unknown) => void = () => {}; const answer = new Promise<unknown>((r) => { settle = r; }); return { answer, settle: (v: unknown) => act(async () => { settle(v); }) }; }
const NO = { ok: false as const, reason: 'The disk is full.' };

describe('something newer from the host does not draw a field anew', () => {
    const made = rulesFor({ preset: 'consent', start: 'owner_gate', project: 'ui', kind: 'convention' }, 'person-1')!;
    const { escalate_to: _to, after: _after, ...rules } = made.workflow;
    const settings = (version: number, weight: number, workflow = rules): CouncilSettings => ({
        cannot: null, version, charter: { default_weight: weight, default_silence_policy: 'escalate', ballot_visibility: 'members' }, lines: charterLines(made.charter),
        workflows: [{ version, rules: workflow, lines: workflowLines(made.workflow) }],
    });
    const sent: CouncilAction[] = [];
    const council = (s: CouncilSettings) => draw(<CouncilSettingsPage council={{ id: 'c1', name: 'UI kit', members: [], settings: s } as unknown as CouncilCard} view={{ projects: ['ui'] } as never}
        state={{ busy: null, act: async (a: CouncilAction) => { sent.push(a); return { ok: true }; } } as never} />);

    it('a council’s own rules: what was typed stays, what was not follows, and it is saved over the version on screen', async () => {
        sent.length = 0;
        await council(settings(4, 1));
        await type('[name="council-weight"]', '7');
        await council({ ...settings(5, 2), charter: { default_weight: 2, default_silence_policy: 'proceed_and_notify', ballot_visibility: 'members' } });
        expect(at('[name="council-weight"]').value).toBe('7');
        expect(at('[data-council-pick="silence/proceed_and_notify"]').getAttribute('aria-checked')).toBe('true');
        await press('[data-council-save="charter"]');
        expect(sent).toEqual([{ kind: 'set-charter', council: 'c1', version: 5, charter: { default_weight: 7, default_silence_policy: 'proceed_and_notify', ballot_visibility: 'members' } }]);
        // Saved: the next change from elsewhere is shown again.
        await council(settings(6, 7));
        await council(settings(7, 3));
        expect(at('[name="council-weight"]').value).toBe('3');
    });

    it('one kind of proposal: the hours being typed stay when the council changes elsewhere', async () => {
        await council(settings(2, 1));
        await press('[data-council-edit="ui/convention"]');
        await type('[name="workflow-hours"]', '10, 5');
        await council(settings(3, 1));
        expect(at('[name="workflow-hours"]').value).toBe('10, 5');
    });

    it('how many app mail turns: a cap set elsewhere does not take the number being typed', async () => {
        const onSet = vi.fn();
        const cap = (n: number) => draw(<AppWakeCapControl agentId="a1" agentName="kai" cap={n} onSet={onSet} />);
        await cap(6);
        await type('[data-app-wake-cap-input]', '20');
        await cap(30);
        expect(at('[data-app-wake-cap-input]').value).toBe('20');
        await press('[data-action="app-wake-cap-set"]');
        expect(onSet).toHaveBeenCalledExactlyOnceWith(20);
        await cap(20);
        await cap(8);
        expect(at('[data-app-wake-cap-input]').value).toBe('8');
    });

    const tab = (url: string, id = 't1') => ({ id, url, title: '', loading: false, canGoBack: false, canGoForward: false, error: null });
    const browser = async (url: string, onNavigate = vi.fn(), id = 't1') => {
        const props = { snapshot: { tabs: [tab(url, id)], active: id, machine: 'here', machines: [], sites: [], presets: [], presetId: '', notice: null }, refusal: null, onNavigate, pageRef: { current: null } } as unknown as GenieBrowserChromeProps;
        await draw(<GenieBrowserChrome {...props} />);
        return onNavigate;
    };
    const ADDRESS = '[data-browser-address]';

    it('the browser’s address: a page that moves by itself does not take what is being typed', async () => {
        await browser('https://one.gen/');
        await type(ADDRESS, 'two.g');
        const onNavigate = await browser('https://one.gen/next');
        expect(at(ADDRESS).value).toBe('two.g');
        await type(ADDRESS, 'two.gen');
        await send(ADDRESS);
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith('two.gen');
        // Opened: it says where the page is, also when that page sends it on.
        await browser('https://two.gen/');
        expect(at(ADDRESS).value).toBe('https://two.gen/');
        await browser('https://two.gen/home');
        expect(at(ADDRESS).value).toBe('https://two.gen/home');
    });

    it('the browser’s address: one that was refused stays, Escape puts the page’s back, and left behind it says where the page is', async () => {
        await browser('https://one.gen/');
        await type(ADDRESS, 'example.com');
        await send(ADDRESS);
        await browser('https://one.gen/');
        expect(at(ADDRESS).value).toBe('example.com');
        await key(ADDRESS, 'Escape');
        expect(at(ADDRESS).value).toBe('https://one.gen/');
        await type(ADDRESS, 'half');
        await act(async () => { at(ADDRESS).blur(); });
        expect(at(ADDRESS).value).toBe('half');
        await browser('https://one.gen/link');
        expect(at(ADDRESS).value).toBe('https://one.gen/link');
    });
});

describe('a form lets go of its words once the host said yes', () => {
    it('Add process: it stays while the host is asked, a no is said in it, and a yes closes it', async () => {
        const gates = [gate(), gate()]; let n = 0;
        await draw(<AddProcessButton workspaces={[{ id: 'w', path: '/w' }]} onAction={(() => gates[n++]!.answer) as never} />);
        await press('[data-action="add-process"]');
        await type('[data-form="add-process"] [name="name"]', 'queue');
        await type('[data-form="add-process"] [name="command"]', 'run it');
        await send('[data-form="add-process"] [name="name"]');
        expect(at('[data-form="add-process"] [name="command"]').value).toBe('run it');
        await send('[data-form="add-process"] [name="name"]');
        expect(n, 'asked once while it waits').toBe(1);
        await gates[0]!.settle(NO);
        expect(said()).toContain('The disk is full.');
        expect(at('[data-form="add-process"] [name="command"]').value).toBe('run it');
        await send('[data-form="add-process"] [name="name"]');
        expect(said()).toBeNull();
        await gates[1]!.settle({ ok: true });
        expect(has('[data-form="add-process"]')).toBe(false);
    });

    it('a project’s vision in Tynn: a no keeps the words, a yes shows them', async () => {
        const gates = [gate(), gate()]; let n = 0;
        const panel = (value: string) => draw(<Editable field="vision" title="Vision" value={value} canEdit busy={false} onSave={() => gates[n++]!.answer} />);
        await panel('Old words');
        await press('[data-home-edit="vision"]');
        await type('textarea', 'New words');
        await send('textarea');
        await gates[0]!.settle(NO);
        expect(at<HTMLTextAreaElement>('textarea').value).toBe('New words');
        expect(said()).toContain('The disk is full.');
        await send('textarea');
        await gates[1]!.settle({ ok: true });
        expect(has('textarea')).toBe(false);
    });

    it('a script key’s name stays when the key was not made', async () => {
        const onCreateKey = vi.fn();
        const card = (more: Partial<AppInboxCardProps> = {}) => draw(<AppInboxCard {...{ state: { url: null, enabled: true, sources: [], revoked: [], scriptKeys: [] }, busy: null, revealed: null, outcome: null, now: 0, onCreateKey, ...more } as unknown as AppInboxCardProps} />);
        await card();
        const NAME = '[data-form="script-key-create"] input';
        await type(NAME, 'nightly');
        await send(NAME);
        expect(onCreateKey).toHaveBeenCalledExactlyOnceWith('nightly');
        await card({ outcome: { ok: false, text: 'The disk is full.', retry: () => {} } });
        expect(at(NAME).value).toBe('nightly');
        // Made after all, by Make a key or by the refusal's own Retry.
        await card({ revealed: { name: 'nightly', token: 'made-up' } });
        expect(at(NAME).value).toBe('');
    });

    it('a tab’s new name: a no keeps the field with it, a yes closes it; Escape sends nothing', async () => {
        const gates = [gate(), gate()]; let n = 0;
        const names = (tabs: TabsState) => tabs.tabs.map((one) => one.name);
        const onSave = vi.fn((_tabs: TabsState) => gates[n++]!.answer), desk = { tabs: [{ id: 't', name: 'Desk', layout: 'single', cells: [null] }] } as unknown as TabsState;
        const shows = (tabs: TabsState) => draw(<DesignedTab tab={tabs.tabs[0]!} tabs={tabs} press={workspacePress('workspace.setting', 'w1', 'workspace_tabs')} renderPanel={() => null} onSave={onSave} />);
        await shows(desk);
        await press('[data-action="rename-tab"]');
        await type('[data-tab-name]', 'Work');
        await key('[data-tab-name]', 'Enter');
        // Enter, then the field losing the cursor: one name, sent once.
        await act(async () => { at('[data-tab-name]').blur(); });
        expect(onSave).toHaveBeenCalledTimes(1);
        expect(names(onSave.mock.calls[0]![0])).toEqual(['Work']);
        expect(at('[data-tab-name]').value).toBe('Work');
        await gates[0]!.settle(NO);
        expect(at('[data-tab-name]').value).toBe('Work');
        expect(at('[data-action-refused]').textContent).toContain('The disk is full.');
        await key('[data-tab-name]', 'Enter');
        await gates[1]!.settle({ ok: true });
        await shows(onSave.mock.calls[1]![0]);
        expect(has('[data-tab-name]')).toBe(false);
        await press('[data-action="rename-tab"]');
        await type('[data-tab-name]', 'Other');
        await key('[data-tab-name]', 'Escape');
        expect(has('[data-tab-name]')).toBe(false);
        expect(onSave).toHaveBeenCalledTimes(2);
    });

    it('a repo to add: a no keeps its name and folder, a yes empties them', async () => {
        const gates = [gate(), gate()]; let n = 0;
        await draw(<AddRepoForm root="/w" onAdd={() => gates[n++]!.answer} />);
        await type('[data-form="add-repo"] [name="name"]', 'api');
        await type('[data-form="add-repo"] [name="path"]', 'repos/api');
        await send('[data-form="add-repo"] [name="name"]');
        await gates[0]!.settle(NO);
        expect(at('[data-form="add-repo"] [name="path"]').value).toBe('repos/api');
        expect(said()).toContain('The disk is full.');
        await send('[data-form="add-repo"] [name="name"]');
        await gates[1]!.settle({ ok: true });
        expect(at('[data-form="add-repo"] [name="path"]').value).toBe('');
        expect(said()).toBeNull();
    });

    it('a commit message and a new branch’s name stay when git said no', async () => {
        const NO_GIT = 'The hook refused it.';
        const asked: string[] = []; const yes = { on: false };
        const call = async (what: string) => {
            asked.push(what);
            if (what === 'list') return { ok: true, value: [{ rel: '', name: 'app' }] };
            if (what === 'status') return { ok: true, value: { branch: 'main', changes: [], ahead: 0, behind: 0 } };
            return yes.on ? { ok: true, value: null } : { ok: false, error: NO_GIT };
        };
        function Panel() { const [repo] = useState(() => ({ call }) as never); return <RepoChangesPanel workspaceId="w" repo={repo} />; }
        await draw(<Panel />);
        const BRANCH = '[aria-label="New branch name"]';
        await type(BRANCH, 'fix/one');
        await press('[data-action="repo-branch"]');
        expect(asked).toContain('branch');
        expect(at(BRANCH).value).toBe('fix/one');
        // The status is read again after it, and that went well: the reason still stands there.
        expect(document.querySelector('[data-repo-error]')?.textContent).toBe(NO_GIT);
        const message = '[data-git-commit-composer] input';
        await type(message, 'Say why');
        await send(message);
        expect(asked).toContain('commit');
        expect(at(message).value).toBe('Say why');
        expect(document.querySelector('[data-repo-error]')?.textContent).toBe(NO_GIT);
        yes.on = true;
        await press('[data-action="repo-branch"]');
        expect(has('[data-repo-error]')).toBe(false);
        expect(at(BRANCH).value).toBe('');
        await send(message);
        expect(at(message).value).toBe('');
    });
});
