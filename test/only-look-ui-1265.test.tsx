// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { workspaceHome, type WindowScope } from '../src/core/workspace-window.js';
import { SHELL_WRITES, Shell, type ShellProps } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot, type UpdateState } from '../src/renderer/bridge.js';
import { AddWorkspaceModal } from '../src/renderer/components/AddWorkspaceModal.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import type { FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { MobileAgent, MobileFiles } from '../src/renderer/components/MobileShell.js';
import { NewAgentModal } from '../src/renderer/components/NewAgentModal.js';
import { StoragePanel } from '../src/renderer/components/StoragePanel.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { pressOn, typeKeys } from './helpers/typing.js';

/**
 * NO BUTTON THAT CAN ONLY BE REFUSED (Tynn #1265). A window that may only look at another machine draws what it reads, says why
 * once, and has nothing to press that would change that machine. The sweep presses everything there is on each page.
 */
const drawn = vi.hoisted(() => ({ files: null as unknown }));
vi.mock('../src/renderer/components/FilesPanel.js', async (original) => ({ ...(await original<object>()), FilesPanel: (props: unknown) => { drawn.files = props; return null; } }));

registerAppIcons();
const WS = 'tynn';
const agent = (id: string, over: Partial<AgentRow> = {}): AgentRow => ({
    id, name: id, provider: 'claude', workspaceId: WS, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaboration: null, ...over,
}) as unknown as AgentRow;
const question = { id: 'q1', source: 'agent-question', agentId: 'a_atlas', agentName: 'a_atlas', workspaceId: WS, workspaceName: 'Tynn', title: 'Title of q1', blocking: true, priority: 'normal', at: 10,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] }, forwardedFrom: null } as unknown as DeckItem;
const approval = { ...question, id: 'q2', title: 'Run the build?', answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'primary' }, { id: 'deny', label: 'Deny', tone: 'neutral' }] } } as unknown as DeckItem;

const WORKSTATION: WindowScope = { kind: 'workstation' };
const ONE: WindowScope = { kind: 'workspace', workspaceId: WS, readonly: false };
type How = 'control' | 'link' | 'view' | 'locked';
const REASON: Readonly<Record<Exclude<How, 'control'>, string>> = {
    link: 'This link only reads: you can look, not change anything.', view: 'studio set you to View: you can look, not change anything.', locked: 'Changes are blocked on studio: you can look, not change anything, until somebody there allows them again.',
};

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, host: HTMLDivElement;
const wrote: string[] = [];
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; wrote.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const render = async (node: ReactNode) => { await act(async () => { root.render(node); }); };

/** Everything handed to the shell that changes the machine it shows says so when it is called. */
const writes = (name: string) => (...args: unknown[]) => { const kind = (args[0] as { kind?: string } | undefined)?.kind; wrote.push(kind ? `${name}:${kind}` : name); return Promise.resolve({ ok: true as const }); };
const handlers = Object.fromEntries((SHELL_WRITES ?? []).filter((n) => /^on/.test(n)).map((n) => [n, writes(n)]));
const agentOps = Object.assign(Object.fromEntries(['onRestart', 'onSwitchDriver', 'onDiagnose', 'onPreviewDelete', 'onConfirmDelete', 'onCancelDelete', 'onSetBudget', 'onSetMode', 'onSetAccessScope', 'onSetAutoApprove', 'onSetManageTabs', 'onSetDrivePages', 'onSetModel'].map((n) => [n, writes(`agentOps.${n}`)])),
    { deletePreview: null, diagnosis: null, lastOutcome: null, budgetUsd: null, mode: 'manual', accessScope: 'self', autoApprove: false, manageTabs: false, drivePages: false, model: null }) as unknown as NonNullable<ShellProps['agentOps']>;
const workspaceOps = {
    asleep: false, agentCount: 1, removePreview: false, lastOutcome: null,
    onHibernate: writes('ws.onHibernate'), onWake: writes('ws.onWake'), onPreviewRemove: writes('ws.onPreviewRemove'), onConfirmRemove: writes('ws.onConfirmRemove'), onCancelRemove: () => {}, onShare: writes('ws.onShare'),
    settings: { values: { auto_index: true }, overridden: [], onSet: writes('ws.settings.onSet'), onReset: writes('ws.settings.onReset') },
    defaultAgent: { agents: [{ id: 'a_atlas', name: 'atlas' }], current: null, onSet: writes('ws.defaultAgent') },
    color: { current: null, onSet: writes('ws.color') },
    repos: { list: [], onAdd: writes('ws.repos.onAdd'), onRemove: writes('ws.repos.onRemove'), onRemoveLock: writes('ws.repos.onRemoveLock'), onOpen: () => {} },
} as unknown as NonNullable<ShellProps['workspaceOps']>;
const features = {
    ...EMPTY_FEATURES, settings: { values: { theme: 'dark', sound: true } },
    hosting: { sites: [], processes: [{ id: 'p1', workspaceId: WS, name: 'queue', kind: 'process', command: 'php artisan queue:work', cwd: '/w/tynn', state: 'running', pid: 1, restarts: 0, problem: null }], adding: null, frontDoor: { running: true, reason: null, blocked: false } },
} as unknown as FeatureData;
const snapshot: GenieSnapshot = {
    ...EMPTY_SNAPSHOT, agents: [agent('a_atlas'), agent('a_birch', { state: 'broken', reason: 'It stopped', fixes: ['Restart'] } as unknown as Partial<AgentRow>)], deckItems: [question, approval], workstation: { name: 'studio', healthy: true },
    workspaces: [{ id: WS, name: 'Tynn', path: '/w/tynn', agentsKnown: true }] as GenieSnapshot['workspaces'],
};
const detail = {
    agent: { id: 'a_atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/tynn', workspaceId: WS }, session: { running: true, turnState: 'working', inTurn: true, cancelTurn: true, startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null },
    rows: [{ id: 'r1', event: { kind: 'message', speaker: 'you', peerName: null, text: 'Hello' }, at: 1 }], turns: 1, cost: null, refusal: null,
} as unknown as NonNullable<ShellProps['agentDetail']>;

function shell(route: string, how: How, scope: WindowScope = WORKSTATION, over: Partial<ShellProps> = {}): ReactNode {
    const windowScope: WindowScope = scope.kind === 'workspace' && how === 'link' ? { ...scope, readonly: true } : scope;
    return (
        <Shell {...handlers} route={route} windowScope={windowScope} snapshot={snapshot} features={features} servable={['dashboard', 'agent', 'workspace', 'hosting', 'settings', 'mail', 'knowledge']}
            agentDetail={detail} agentResolved selectedRowId={null} chatThread={{ agentId: 'a_atlas', name: 'atlas', rows: detail.rows } as unknown as ShellProps['chatThread']} pinned={null} files={NO_FILES} agentOps={agentOps} workspaceOps={workspaceOps} siteGuest={how === 'control' ? scope.kind === 'workspace' ? 'open' : undefined : 'look'}
            remote={{ host: 'studio', driver: null, driving: how === 'control', locked: how === 'locked', viewOnly: how === 'view', readonly: how === 'link', isOwner: false, onTakeControl: () => { wrote.push('takeControl'); }, onDisconnect: () => {} }}
            onNavigate={() => {}} onOpenAgent={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onCloseChat={() => {}} onAddAgent={writes('onAddAgent')} onAddWorkspace={writes('onAddWorkspace')}
            onSend={writes('onSend') as unknown as ShellProps['onSend']} answeringApproval={null} onAnswerApproval={writes('onAnswerApproval')} onAnswerDeckItem={writes('onAnswerDeckItem')} onFeature={writes('onFeature') as unknown as ShellProps['onFeature']} {...over} />
    );
}
const off = (el: Element) => (el as HTMLButtonElement).disabled === true || el.closest('fieldset[disabled], [inert]') !== null;
const pressable = () => [...document.body.querySelectorAll<HTMLElement>('button, [role="switch"], [role="menuitem"], input[type="checkbox"], input[type="radio"], summary')].filter((el) => !off(el));
const named = (el: HTMLElement) => el.getAttribute('data-action') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? '?';

/** Presses each control of the page, each on a page drawn anew, and says which of them asked the machine for a change. */
async function sweep(page: () => ReactNode): Promise<{ readonly pressed: number; readonly changed: string[] }> {
    await render(page());
    const count = pressable().length;
    const changed = wrote.map((w) => `by itself → ${w}`);
    for (let i = 0; i < count; i += 1) {
        act(() => root.unmount());
        root = createRoot(host);
        await render(page());
        const el = pressable()[i];
        if (!el) continue;
        wrote.length = 0;
        const name = named(el);
        await act(async () => { el.click(); });
        changed.push(...wrote.map((w) => `${name} → ${w}`));
    }
    return { pressed: count, changed };
}

const PAGES: readonly (readonly [string, string, WindowScope])[] = [
    ['the Dashboard', 'genie://dashboard', WORKSTATION],
    ['a workspace', workspaceHome(WS), WORKSTATION],
    ['a workspace’s settings', `genie://workspace/${WS}?view=settings`, WORKSTATION],
    ['an agent', 'genie://agent/a_atlas', WORKSTATION],
    ['an agent’s settings', 'genie://agent/a_atlas?tab=settings', WORKSTATION],
    ['Settings', 'genie://settings', WORKSTATION],
    ['Hosting', 'genie://hosting', WORKSTATION],
    ['Hosting, Processes', 'genie://hosting?tab=processes', WORKSTATION],
    ['Hosting, Services', 'genie://hosting?tab=services', WORKSTATION],
    ['a link to one workspace', workspaceHome(WS), ONE],
    ['a link to one workspace, an agent', 'genie://agent/a_atlas', ONE],
];

describe.each(PAGES)('%s', (_page, route, scope) => {
    it.each(['view', 'link', 'locked'] as const)('%s: nothing that can be pressed changes the machine, and it says why', async (how) => {
        const { pressed, changed } = await sweep(() => shell(route, how, scope));
        expect(pressed, 'the page is drawn').toBeGreaterThan(0);
        expect(changed).toEqual([]);
        await render(shell(route, how, scope));
        expect(document.body.textContent).toMatch(how === 'link' && scope.kind === 'workspace' ? /This link only reads|read-only access/ : new RegExp(REASON[how].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    });

    it('CONTROL: with Control the same pages do have controls that change it', async () => {
        const { changed } = await sweep(() => shell(route, 'control', scope));
        expect(changed.length).toBeGreaterThan(0);
        await render(shell(route, 'control', scope));
        expect(document.body.querySelector('[data-only-look]')).toBeNull();
    });
}, 60_000);

describe('switched while the window is open', () => {
    it('the controls come and go with no reconnect, and what was typed is kept', async () => {
        await render(shell(workspaceHome(WS), 'control'));
        // The composer is an editable box, not a textarea: it holds paste pills.
        const composer = '[data-chat-composer] [role="textbox"]', box = document.body.querySelector<HTMLElement>(composer)!;
        expect(box, 'the composer').not.toBeNull();
        await act(async () => { box.textContent = 'half a thought'; box.dispatchEvent(new Event('input', { bubbles: true })); });
        expect(document.body.querySelector('[data-add-agent]')).not.toBeNull();
        await render(shell(workspaceHome(WS), 'view'));
        expect(document.body.querySelector('[data-add-agent]')).toBeNull();
        expect(document.body.querySelector('[data-chat-blocked]')?.textContent).toContain('You can follow the agents, not message them.');
        await render(shell(workspaceHome(WS), 'control'));
        expect(document.body.querySelector(composer)?.textContent).toBe('half a thought');
        expect(document.body.querySelector('[data-add-agent]')).not.toBeNull();
    });

    it('Settings: the values are read, the controls are off, and the sections still open', async () => {
        await render(shell('genie://settings', 'view'));
        const values = document.body.querySelector('[data-look-off]');
        expect(values).not.toBeNull();
        expect((values as HTMLFieldSetElement).disabled).toBe(true);
        expect(values!.querySelectorAll('button, input, select').length).toBeGreaterThan(0);
        await render(shell('genie://settings', 'control'));
        expect(document.body.querySelector('[data-look-off]')).toBeNull();
    });

    /** The host's updater, as a window is given it: what it says, and each verb that changes the machine. */
    const updater = (state: Partial<UpdateState>): NonNullable<ShellProps['updates']> => ({
        state: async () => ({ phase: 'none', version: null, percent: null, error: null, checkedAt: 1, ...state }), subscribe: () => () => {},
        ...Object.fromEntries(['check', 'download', 'install', 'forceDrain', 'openLauncher'].map((n) => [n, writes(`updates.${n}`)])),
    }) as unknown as NonNullable<ShellProps['updates']>;

    it('Settings: when the machine last checked for updates is read on View as with Control', async () => {
        const updates = updater({});
        for (const how of ['control', 'view'] as const) {
            await render(shell('genie://settings', how, WORKSTATION, { updates }));
            expect(document.body.querySelector('[data-update-status]')?.textContent, how).toMatch(/^Up to date — checked /);
        }
    });

    it.each(['genie://settings', 'genie://dashboard'])('%s: an update that waits there is not offered on View', async (route) => {
        const updates = updater({ phase: 'available', version: '9.9.9' });
        const { changed } = await sweep(() => shell(route, 'view', WORKSTATION, { updates }));
        expect(changed).toEqual([]);
        await render(shell('genie://dashboard', 'view', WORKSTATION, { updates }));
        expect(document.body.textContent).not.toContain('9.9.9');
        await render(shell('genie://dashboard', 'control', WORKSTATION, { updates }));
        expect(document.body.innerHTML, 'CONTROL: it is offered with Control').toContain('9.9.9');
    }, 60_000);

    it.each([['processes', 'No background processes yet.', 'Add one'], ['services', 'No service engines yet.', 'Add an engine']])('Hosting, %s: an empty page says so on View, and does not say to add one', async (tab, empty, add) => {
        const none = { ...features, hosting: { ...features.hosting, processes: [] }, services: { instances: [], adding: null, updating: null } } as unknown as FeatureData;
        await render(shell(`genie://hosting?tab=${tab}`, 'view', WORKSTATION, { features: none }));
        expect(document.body.textContent).toContain(empty);
        expect(document.body.textContent).not.toContain(add);
        await render(shell(`genie://hosting?tab=${tab}`, 'control', WORKSTATION, { features: none }));
        expect(document.body.textContent).toContain(`${empty} ${add}`);
    });

    /** Tynn #1522: a host of an earlier version, or the moment before View reaches the page, still has all of it. */
    it('Settings, Toolchain: no Install, and nothing to change in the person’s own files', async () => {
        const missing = (tool: string) => ({ tool, installed: null, latest: null, tone: 'not-installed', source: null });
        const install = { label: 'pacman -S (as administrator)', elevated: true };
        const toolchain = {
            tools: [missing('php'), missing('docker'), missing('git')], checkedAt: 1, defaults: { php: null, node: null, go: null, python: null, dotnet: null, rust: null, ruby: null, java: null },
            installs: { php: install, docker: install, git: install }, php: { managed: [], system: null, available: [{ version: '8.5.12', installed: false }] },
            machinePath: { applied: false, where: [], entries: ['/h/tc/bin'], targets: ['/h/.profile'] },
        };
        const with_ = { ...features, toolchain } as unknown as FeatureData;
        const offered = () => document.body.querySelectorAll('[data-action="toolchain-install"], [data-card-primary="install"], [data-machine-path]').length;
        await render(shell('genie://settings/toolchain', 'control', WORKSTATION, { features: with_ }));
        expect(offered(), 'CONTROL: with Control they are offered').toBeGreaterThan(3);
        for (const how of ['view', 'link', 'locked'] as const) {
            await render(shell('genie://settings/toolchain', how, WORKSTATION, { features: with_ }));
            expect(document.body.querySelectorAll('[data-tool-card]').length, `${how}: the tools are there`).toBeGreaterThan(2);
            expect(offered(), how).toBe(0);
        }
    });

    it('the badge says what this window may do', async () => {
        for (const [how, words] of [['view', 'view only'], ['link', 'read only'], ['locked', 'changes blocked']] as const) {
            await render(shell('genie://dashboard', how));
            expect(document.body.querySelector('[data-remote-badge]')?.textContent).toContain(words);
        }
    });
});

const look = (why: string | null, node: ReactNode) => <OnlyLookProvider reason={why}>{node}</OnlyLookProvider>;
const WHY = REASON.view;
const at = <T extends Element = HTMLElement>(selector: string) => document.body.querySelector<T>(selector);

describe('a dialog that is open as View is turned on', () => {
    it('a new agent: its name stays, Create is off, Cancel is not', async () => {
        const onCreate = vi.fn(async () => ({ ok: true as const })), onClose = vi.fn();
        const dialog = <NewAgentModal workspaceName="Tynn" onCreate={onCreate} onClose={onClose} />;
        await render(look(null, dialog));
        const name = at<HTMLInputElement>('[data-new-agent-field="name"]')!;
        const fill = (field: HTMLInputElement, text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
        await fill(name, 'cedar');
        await fill(at<HTMLInputElement>('[data-new-agent-field="purpose"]')!, 'Docs');
        expect(off(at('[data-action="create-agent"]')!)).toBe(false);
        await render(look(WHY, dialog));
        expect(at<HTMLInputElement>('[data-new-agent-field="name"]')!.value).toBe('cedar');
        expect(off(at('[data-action="create-agent"]')!)).toBe(true);
        expect(at('[data-only-look]')?.textContent).toBe(WHY);
        pressOn([...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!);
        expect(onClose).toHaveBeenCalled();
        await render(look(null, dialog));
        expect(off(at('[data-action="create-agent"]')!)).toBe(false);
    });

    it('a new workspace: Create is off', async () => {
        const dialog = <AddWorkspaceModal open primaryWorkspace="/w" sep="/" browseParent={async () => null} create={async () => ({ ok: false, reason: 'no' })} github={null} onGithub={() => {}} onCreated={() => {}} onOpenExisting={() => {}} onGit={() => {}} onTynn={() => {}} onClose={() => {}} />;
        await render(look(null, dialog));
        pressOn(at('[data-add-source]'));
        expect(at('[data-action="create-workspace"]')!.closest('fieldset[disabled]')).toBeNull();
        await render(look(WHY, dialog));
        expect(at('[data-action="create-workspace"]')!.closest('fieldset[disabled]')).not.toBeNull();
    });
});

describe('the pieces that read by themselves', () => {
    it('Storage measures nothing, and says that it is not measured', async () => {
        const onAction = vi.fn();
        await render(look(WHY, <StoragePanel workspaceId={WS} view={null as never} onAction={onAction} />));
        expect(onAction).not.toHaveBeenCalled();
        expect(at('[data-storage-unmeasured]')).not.toBeNull();
        await render(look(null, <StoragePanel workspaceId={WS} view={null as never} onAction={onAction} />));
        expect(onAction).toHaveBeenCalledWith({ kind: 'storage.measure', workspaceId: WS });
    });

    it('Files: New, Rename, Duplicate and Delete are in the menus with Control, and not on View', async () => {
        const files = { ...NO_FILES, create: vi.fn(), rename: vi.fn(), duplicate: vi.fn(), trash: vi.fn() } as unknown as typeof NO_FILES;
        // The whole panel: a pane of one file has none of them for anybody.
        const panel = <FilesPanelContainer workspace={{ id: WS, path: '/w/tynn' } as never} files={files} pinned={false} onPin={() => {}} onClose={() => {}} />;
        const edits = () => (drawn.files as FilesPanelProps).fileActions!.edit;
        await render(look(null, panel));
        expect(edits(), 'CONTROL').toBe(true);
        await render(look(WHY, panel));
        expect(edits()).toBe(false);
        await render(look(null, panel));
        expect(edits()).toBe(true);
    });

    it('Files: read and not edited; what was typed is back when it may act again', async () => {
        const write = vi.fn(async () => ({ ok: true as const, sha: 's2' }));
        const files = { ...NO_FILES, open: async (_w: string, path: string) => ({ ok: true as const, path, text: 'one', sha: 's1' }), write,
            create: vi.fn(), rename: vi.fn(), duplicate: vi.fn(), trash: vi.fn() } as unknown as typeof NO_FILES;
        const panel = <FilesPanelContainer workspace={{ id: WS, path: '/w/tynn' } as never} files={files} pinned={false} single="a.txt" onPin={() => {}} onClose={() => {}} />;
        const now = () => drawn.files as FilesPanelProps;
        await render(look(null, panel));
        await act(async () => { now().edit!.onChange('one two'); });
        expect(now().edit!.dirty).toBe(true);
        await render(look(WHY, panel));
        expect(now().edit).toBeUndefined();
        expect((now().open as { text: string }).text).toBe('one two');
        expect(at('[data-only-look]')?.textContent).toBe(WHY);
        await render(look(null, panel));
        expect(now().edit!.dirty).toBe(true);
        expect(write).not.toHaveBeenCalled();
    });
});

it('a council: read, with no New, Add, steward or weight to press', async () => {
    const member = { id: 'agent_a', name: 'atlas', provider: 'claude', here: true, weight: 2, own: false, steward: false, suspended: null, blocks: null, waiting: [] };
    const council = { id: 'c1', slug: 'ui-kit', name: 'UI kit', domain: 'How the kit looks', subjects: ['style'], members: [member], proposals: [], earlier: 0, cannot: null, settings: { cannot: null, version: 1, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' }, lines: [], workflows: [] } };
    const acted = vi.fn(async () => ({ ok: true as const }));
    const bridge = { overview: async () => ({ stopped: null, cannot: null, councils: [council], agents: [{ ...member, workspace: 'ui' }, { ...member, id: 'agent_b', name: 'birch', workspace: 'ui' }], projects: ['ui'] }), proposal: async () => null, act: acted, subscribe: (l: () => void) => { queueMicrotask(l); return () => {}; } } as never;
    const page = (slug: string | null) => <CouncilsSurface bridge={bridge} council={slug} proposal={null} onNavigate={() => {}} />;
    await render(look(null, page(null)));
    expect(at('[data-council-new]')).not.toBeNull();
    await render(look(WHY, page(null)));
    expect(at('[data-council-new]')).toBeNull();
    expect(at('[data-only-look]')?.textContent).toBe(WHY);
    await render(look(null, page('ui-kit')));
    expect(off(at('[data-council-steward="agent_a"]')!)).toBe(false);
    expect(at('[data-council-add]')).not.toBeNull();
    await render(look(WHY, page('ui-kit')));
    expect(off(at('[data-council-steward="agent_a"]')!)).toBe(true);
    expect(at('[data-council-add]')).toBeNull();
    expect(at<HTMLInputElement>('[data-council-member="agent_a"] input')?.value).toBe('2');
});

it('the phone: a folder is read, and takes no upload', async () => {
    const folder = (onUpload?: (files: File[]) => void) => <MobileFiles workspaceName="Tynn" path="" entries={[]} onOpen={() => {}} onUp={() => {}} onBack={() => {}} onUpload={onUpload} uploading={false} outcome={null} />;
    await render(look(null, folder(() => {})));
    expect(at('[data-action="upload"]')).not.toBeNull();
    await render(look(WHY, folder()));
    expect(at('[data-action="upload"]')).toBeNull();
    expect(at('[data-action="upload-photo"]')).toBeNull();
    expect(at('[data-only-look]')?.textContent).toBe(WHY);
});

it('the phone: an agent is followed; the message begun stays in its box, which is off', async () => {
    const onSend = vi.fn();
    const page = (readOnly: boolean) => <MobileAgent detail={detail as never} sending={false} onBack={() => {}} onSend={onSend} onStart={() => {}} onResumeLimit={() => {}} needs={[approval]} answering={null} onAnswer={() => {}} readOnly={readOnly} />;
    await render(look(null, page(false)));
    const box = at<HTMLTextAreaElement>('[data-mobile-composer] textarea')!;
    act(() => box.focus());
    typeKeys(box, 'half');
    expect(off(at('[data-action="send-prompt"]')!)).toBe(false);
    await render(look(WHY, page(true)));
    expect(at<HTMLTextAreaElement>('[data-mobile-composer] textarea')!.value).toBe('half');
    expect(off(at('[data-action="send-prompt"]')!)).toBe(true);
    expect(at('[data-only-look]')?.textContent).toBe(WHY);
    expect([...document.body.querySelectorAll('[data-mobile-waiting] button')].filter((b) => !off(b)).map((b) => b.textContent)).not.toContain('Allow');
    await render(look(null, page(false)));
    expect(off(at('[data-action="send-prompt"]')!)).toBe(false);
});
