// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAP_TYNN_LIVE, capability } from '../src/core/protocol-version.js';
import { parseBoard, parseDetail } from '../src/core/tynn-board.js';
import { parseIssueQueue } from '../src/core/tynn-issues.js';
import type { TynnTabHost } from '../src/core/tynn-pages.js';
import { leftInTynnWords } from '../src/core/agent-archive.js';
import { noticeStays } from '../src/core/dock.js';
import { lookOnlyIssues, lookOnlyTynn } from '../src/core/tynn-look.js';
import { viewMissing } from '../src/core/view-missing.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { TynnBlock } from '../src/renderer/components/FeatureSurfaces.js';
import { TynnIssuesPanel } from '../src/renderer/components/TynnIssuesPanel.js';
import { TynnSpikesPanel } from '../src/renderer/components/TynnSpikesPanel.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { Shell } from '../src/renderer/Shell.js';
import { tynnClosedFor, tynnDoor, type TynnWindow } from '../src/renderer/tynn-door.js';
import { boardJson, card, sliceJson } from './tynn-board-fixture.js';

/**
 * THE TYNN TAB IN A WINDOW ON ANOTHER OF YOUR COMPUTERS (Tynn #1832). It is the same tab. A window that may only look reads
 * every page and has nothing to press that changes Tynn. An address that names a tab this window does not have says why,
 * with a way back: it used to draw an empty page.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const $ = (sel: string) => host.querySelector(sel);
const draw = (ui: React.ReactElement) => act(async () => { root.render(ui); await new Promise((r) => setTimeout(r, 0)); });
const noop = () => undefined;

const live = { schema: 1, capabilities: [capability(CAP_TYNN_LIVE, 1)] } as unknown as TynnWindow['protocol'];
const other = (over: Partial<TynnWindow> = {}): TynnWindow => ({ connected: true, host: 'studio', isOwner: true, workspaceId: null, protocol: live, ...over });
const full = () => ({ read: vi.fn(), act: vi.fn(), page: vi.fn(), pageAct: vi.fn(), changes: vi.fn(), watch: vi.fn(), featuresWatch: vi.fn() }) as unknown as TynnTabHost;

describe('which window has the tab', () => {
    it('this computer\'s own window, whole, whatever it is connected to', () => {
        const h = full();
        expect(tynnDoor(null, h)).toBe(h);
        expect(tynnClosedFor(null)).toBeNull();
    });

    it('the owner\'s window on another of their computers, to act or to look', () => {
        for (const w of [other(), other({ viewOnly: true }), other({ readonly: true })]) {
            expect(Object.keys(tynnDoor(w, full())!).sort()).toEqual(Object.keys(full()).sort());
            expect(tynnClosedFor(w)).toBeNull();
        }
    });

    it('nobody else, and the reason names the computer', () => {
        for (const w of [other({ isOwner: false }), other({ isOwner: false, workspaceId: 'ws' }), other({ isOwner: false, viewOnly: true })]) {
            expect(tynnDoor(w, full())).toBeUndefined();
            expect(tynnClosedFor(w)).toBe('Tynn on studio is signed in as its owner, so only its owner can use it.');
        }
    });

    it('a computer that is not connected yet has no tab and gives no reason: who this is, it has not said', () => {
        const w = other({ connected: false, isOwner: false, host: null, protocol: null });
        expect(tynnDoor(w, full())).toBeUndefined();
        expect(tynnClosedFor(w)).toBeNull();
    });

    it('a Genie there that cannot send what changes: the tab is there, and it is not live', () => {
        const got = tynnDoor(other({ protocol: { schema: 1, capabilities: [] } as never }), full())!;
        expect(Object.keys(got).sort()).toEqual(['act', 'page', 'pageAct', 'read']);
    });
});

/** Everything in the tab that changes something in Tynn, or opens a form that does. */
const CHANGES = [
    '[data-tynn-verb]', '[data-tynn-pull-next]', '[data-tynn-new]', '[data-tynn-new-release]', '[data-tynn-release-edit]',
    '[data-tynn-slice-edit]', '[data-tynn-slice-move]', '[data-tynn-slice-delete]', '[data-tynn-accept]', '[data-tynn-reject]',
    '[data-tynn-task-new]', '[data-tynn-task-edit]', '[data-tynn-task-verb]', '[data-tynn-assign]',
];
const offered = () => CHANGES.filter((sel) => $(sel) !== null);
const WHY = 'studio set you to View: you can look, not change anything.';
const view = () => parseBoard(boardJson([card('a', 'ready'), card('b', 'running'), card('p', 'proposed')], { can_act: true }), {})!;
const detail = () => parseDetail(sliceJson('a', { state: 'ready', state_label: 'Ready', can_act: true, tasks: [{ id: 't1', task_number: 1, title: 'Columns', status: 'doing', order: 1 }] }))!;
const boardHost = () => {
    const writes = vi.fn(async () => ({ ok: true as const }));
    return { writes, host: { read: async () => ({ ok: true as const, view: view(), detail: detail() }), act: writes } as unknown as TynnTabHost };
};

describe('a window that may only look', () => {
    it('reads the board and its open Slice, and has nothing to press that changes them', async () => {
        const b = boardHost();
        await draw(<OnlyLookProvider reason={WHY}><TynnTab workspaceId="ws" host={b.host} /></OnlyLookProvider>);
        expect($('[data-tynn-tab]')?.textContent).toContain('Slice a');
        expect($('[data-tynn-detail]')?.textContent).toContain('Columns');
        expect(offered()).toEqual([]);
        expect($('[data-tynn-read-only]')).not.toBeNull();
        expect(b.writes).not.toHaveBeenCalled();
    });

    it('CONTROL: the same tab in a window that may act has them, and it follows when that changes', async () => {
        const b = boardHost();
        const at = (why: string | null) => <OnlyLookProvider reason={why}><TynnTab workspaceId="ws" host={b.host} /></OnlyLookProvider>;
        await draw(at(null));
        expect(offered()).toContain('[data-tynn-verb]');
        expect(offered()).toContain('[data-tynn-task-new]');
        await draw(at(WHY));
        expect(offered()).toEqual([]);
        await draw(at(null));
        expect(offered()).toContain('[data-tynn-verb]');
    });

    it('every page it reads says that nothing may be changed, and keeps all the rest', async () => {
        const answers: Record<string, unknown> = {
            home: { ok: true, page: 'home', view: { section: 'details', dashboard: { n: 1 }, details: { canEdit: true, vision: 'V' } } },
            features: { ok: true, page: 'features', view: { canManage: true, features: [1] } },
            rules: { ok: true, page: 'rules', view: { access: 'owner', canManage: true, proposals: [{ id: 'x', canDecide: true }], agents: [2] } },
            issues: { ok: true, page: 'issues', view: { canTriage: true, issues: [3] } },
            releases: { ok: true, page: 'releases', view: { releases: [4] } },
            spikes: { ok: true, page: 'spikes', view: { groups: [5] } },
        };
        const h = lookOnlyTynn({ ...full(), page: async (_ws: string, p: string) => answers[p] } as never, WHY);
        const read = async (p: string) => ((await h.page!('ws', p as never, {})) as unknown as { view: unknown }).view;
        expect(await read('home')).toEqual({ section: 'details', dashboard: { n: 1 }, details: { canEdit: false, vision: 'V' } });
        expect(await read('features')).toEqual({ canManage: false, features: [1] });
        expect(await read('rules')).toEqual({ access: 'owner', canManage: false, proposals: [{ id: 'x', canDecide: false }], agents: [2] });
        expect(await read('issues')).toEqual({ canTriage: false, issues: [3] });
        expect(await read('releases')).toEqual({ releases: [4] });
        expect(await read('spikes')).toEqual({ groups: [5] });
    });

    it('a page that is not the owner\'s to read, and a refusal, stay as they came', async () => {
        const refused = { ok: false, state: 'error', reason: 'gone' };
        const h = lookOnlyTynn({ ...full(), read: async () => refused, page: async () => ({ ok: true, page: 'rules', view: { access: 'not-owner' } }) } as never, WHY);
        expect(await h.read('ws', {})).toBe(refused);
        expect(await h.page!('ws', 'rules', {})).toEqual({ ok: true, page: 'rules', view: { access: 'not-owner' } });
    });

    it('an action that was still on the screen is refused in words, and never sent', async () => {
        const raw = full();
        const h = lookOnlyTynn(raw, WHY);
        const no = { ok: false, state: 'error', reason: WHY };
        expect(await h.act('ws', { action: 'slice.run', ids: { slice: 'a' } } as never)).toEqual(no);
        expect(await h.pageAct!('ws', { action: 'details.update', body: {} })).toEqual(no);
        expect(raw.act).not.toHaveBeenCalled();
        expect(raw.pageAct).not.toHaveBeenCalled();
        const issues = { read: vi.fn(), act: vi.fn() };
        expect(await lookOnlyIssues(issues as never, WHY).act('ws', { action: 'issue.create', issueId: null })).toEqual(no);
        expect(issues.act).not.toHaveBeenCalled();
    });

    it('what the Genie there cannot do stays absent', () => {
        const b = boardHost();
        expect(Object.keys(lookOnlyTynn(b.host, WHY)).sort()).toEqual(['act', 'read']);
        expect(Object.keys(lookOnlyTynn(full(), WHY)).sort()).toEqual(Object.keys(full()).sort());
    });

    const ISSUE = {
        id: 'i1', issue_number: 7, title: 'Dark mode', description: 'Please', status: 'open', type: 'fix', priority: 'normal', source: 'issue', context_url: null,
        from: 'Ada', release_number: null, feature_ids: [], solutions: [], actions: ['propose', 'discard'], links: [], slices: [], spike_group: null, github: null, created_at: '2026-10-31T10:00:00+00:00',
    };
    const queue = parseIssueQueue({
        project_id: 'p1', cursor: 'c1', issues: [ISSUE], filters: { status: 'open', source: null, q: '' }, statuses: ['open'], features: [],
        triage_releases: [{ id: 'r1', number: '0.4', title: 'Now', status: 'active' }], can_triage: true,
    })!;
    it('the issues: no new one, and an open one is text to read, with no field to type in (Tynn #1828)', async () => {
        const seen = async (why: string | null) => {
            const from = { read: async () => ({ ok: true as const, view: queue }), act: async () => ({ ok: true as const, issue: null }) };
            const r = await (why === null ? from : lookOnlyIssues(from, why)).read('ws', {});
            if (!r.ok) throw new Error('not read');
            await draw(<OnlyLookProvider reason={why}><TynnIssuesPanel state={{ state: 'ready', view: r.view }} open="i1" onFilters={noop} onAction={noop} /></OnlyLookProvider>);
            const fields = [...host.querySelectorAll<HTMLInputElement>('[data-issue-form] input, [data-issue-form] textarea, [data-issue-form] select')];
            return {
                newOne: $('[data-issues-new]') !== null, triage: $('[data-issue-triage-row]') !== null,
                title: fields.filter((f) => f.getAttribute('aria-label') === 'Title').map((f) => [f.value, f.disabled]), fields: fields.length > 0,
                read: $('[data-issue-read] h4')?.textContent ?? null, body: $('[data-issue-read]')?.textContent?.includes('Please') ?? null,
            };
        };
        expect(await seen(null)).toEqual({ newOne: true, triage: true, title: [['Dark mode', false]], fields: true, read: null, body: null });
        expect(await seen(WHY)).toEqual({ newOne: false, triage: false, title: [], fields: false, read: 'Dark mode', body: true });
    });

    it('a form for a new issue left open is put away while it may only look', async () => {
        const at = (why: string | null) => <OnlyLookProvider reason={why}><TynnIssuesPanel state={{ state: 'ready', view: queue }} open="new" onFilters={noop} onAction={noop} /></OnlyLookProvider>;
        await draw(at(null));
        expect($('[data-issue-form="new"]')).not.toBeNull();
        await draw(at(WHY));
        expect($('[data-issue-form="new"]')).toBeNull();
    });

    it('the Spikes: a group that is ready to decide is read, and not decided here', async () => {
        const group = {
            id: 'g7', number: 7, question: 'Which one?', state: 'open', revision: 1, repository: null, successBoundary: null, baseline: null, timeboxEndsAt: null, overdue: false, hiddenSpikes: 0,
            spikes: [{ id: 's1', number: 1, title: 'A', state: 'awaiting_review', stateLabel: 'Awaiting review', overdue: false, winner: false, results: [] }],
            memo: null, signoff: { label: null, url: null }, followOn: null,
        };
        const seen = async (why: string | null) => {
            await draw(<OnlyLookProvider reason={why}><TynnSpikesPanel state={{ state: 'ready', view: { groups: [{ id: 'g7', number: 7, question: 'Which one?', state: 'open', timeboxEndsAt: null, overdue: false, spikeCount: 1, hiddenSpikes: 0, awaitingReview: 1 }], chosen: 7, group, groupRefused: null } as never }} onGroup={noop} onDecide={noop} decide={null} /></OnlyLookProvider>);
            expect($('[data-spike-question]')?.textContent).toContain('Which one?');
            return $('[data-spike-decide-open]') !== null;
        };
        expect(await seen(null)).toBe(true);
        expect(await seen(WHY)).toBe(false);
    });
});

describe('an address that names a tab this window does not have', () => {
    const base = { workspace: 'Shop', linked: true, read: true, here: true, closed: null, shared: false } as const;

    it('says why, for each of them', () => {
        expect(viewMissing({ ...base, view: 'tynn' })).toBeNull();
        expect(viewMissing({ ...base, view: 'github' })).toBeNull();
        expect(viewMissing({ ...base, view: 'storage' })).toBeNull();
        expect(viewMissing({ ...base, view: 'home', linked: false, here: false })).toBeNull();
        expect(viewMissing({ ...base, view: 'tynn', here: false, closed: 'Only its owner.' })).toBe('Only its owner.');
        expect(viewMissing({ ...base, view: 'tynn', linked: false })).toBe('Shop is not linked to a Tynn project.');
        expect(viewMissing({ ...base, view: 'github', linked: false, here: false })).toBe('Shop is not linked to a Tynn project, so there is no GitHub to show.');
        expect(viewMissing({ ...base, view: 'tynn', here: false })).toBe('This Genie does not have the Tynn tab.');
        expect(viewMissing({ ...base, view: 'storage', here: false })).toBe('This Genie does not show the storage of a workspace.');
    });

    it('one workspace was shared: its GitHub and its storage were not, and it never waits for them', () => {
        for (const view of ['github', 'storage'] as const) expect(viewMissing({ ...base, view, linked: false, read: false, here: false, shared: true })).toBe('This tab is not part of what is shared with you.');
        expect(viewMissing({ ...base, view: 'tynn', linked: false, read: false, here: false, shared: true, closed: 'Only its owner.' })).toBe('Only its owner.');
    });

    it('not read yet is not "not linked"', () => {
        for (const view of ['tynn', 'github', 'storage'] as const) expect(viewMissing({ ...base, view, linked: false, read: false, here: false })).toBe('Reading…');
    });

    const board = boardHost().host;
    const shell = (route: string, over: object, onNavigate: (route: string) => void = noop) => (
        <Shell
            route={route} snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws', name: 'Shop', path: '/srv/ws', agentsKnown: true }] } as never} servable={['dashboard', 'agent', 'workspace']}
            agentDetail={null} agentResolved selectedRowId={null} chatThread={null} chatSession={null} pinned={null} onNavigate={onNavigate} onOpenAgent={noop} onAddAgent={noop} onAddWorkspace={noop}
            onOpenPalette={noop} onSelectRow={noop} onSend={noop} onCloseChat={noop} answeringApproval={null} onAnswerApproval={noop} onAnswerDeckItem={noop} {...over}
        />
    );
    const linked = { ...EMPTY_FEATURES, issueWatch: { ws: { linked: true } } };

    it('the page says it, and one press leads back to the workspace', async () => {
        const went: string[] = [];
        await draw(shell('genie://workspace/ws?view=tynn', { features: linked, tynnClosed: 'Tynn on studio is signed in as its owner, so only its owner can use it.' }, (r) => went.push(r)));
        expect($('[data-view-missing="tynn"]')?.textContent).toContain('Tynn on studio is signed in as its owner, so only its owner can use it.');
        expect($('[data-workspace-tab="tynn"]')).toBeNull();
        act(() => { ($('[data-view-missing] button') as HTMLElement).click(); });
        expect(went).toEqual(['genie://workspace/ws']);
    });

    it('CONTROL: where the tab is there, it is drawn and nothing is said to be missing', async () => {
        await draw(shell('genie://workspace/ws?view=tynn', { features: linked, tynnBoard: board }));
        expect($('[data-view-missing]')).toBeNull();
        expect($('[data-workspace-body="tynn"] [data-tynn-tab]')).not.toBeNull();
    });

    it('a window that may only look has the tab, with the reason over it', async () => {
        await draw(shell('genie://workspace/ws?view=tynn', { features: linked, tynnBoard: board, remote: { host: 'studio', viewOnly: true } }));
        expect($('[data-workspace-body="tynn"] [data-only-look]')?.textContent).toContain('you can look');
        expect($('[data-workspace-body="tynn"] [data-tynn-tab]')?.closest('.hidden')).toBeFalsy();
        expect($('[data-workspace-body="tynn"]')?.textContent).toContain('Slice a');
        expect(offered()).toEqual([]);
    });

    const watched = { state: 'ok', entitled: true, repos: [{ owner: 'acme', repo: 'site', slug: 'acme/site', enabled: true, includeUpstream: false, isFork: false, upstreamSlug: null }] };
    const github = { ...EMPTY_FEATURES, issueWatch: { ws: { linked: true, line: { tone: 'ok', text: 'Live' }, counts: null, repos: [], feedback: [], empty: null, recent: [], watched } } };
    it.each([['Tynn may not be used', 'Only its owner.', true], ['CONTROL: it may', null, false]] as const)('GitHub, where %s: which repositories Tynn watches is read, with whose it is to change', async (_where, tynnClosed, off) => {
        await draw(shell('genie://workspace/ws?view=github', { features: github, tynnClosed }));
        const box = $('[data-watched-repo="acme/site"] input, [data-watched-repo="acme/site"] button') as HTMLInputElement | null;
        expect(box?.disabled).toBe(off);
        expect($('[data-issue-watch-refresh]') === null, 'to have Tynn read them again').toBe(off);
        expect($('[data-issue-watch-watched]')?.textContent?.includes('Only the owner of this computer can change this.')).toBe(off);
    });

    it('GitHub, an old list: nobody is told of a Refresh they do not have', async () => {
        const old = { ...EMPTY_FEATURES, issueWatch: { ws: { ...github.issueWatch.ws, line: { tone: 'warn', text: 'Tynn last sent this list 3h ago — it may be out of date. Refresh asks for it now.' } } } };
        for (const [tynnClosed, says] of [['Only its owner.', false], [null, true]] as const) {
            await draw(shell('genie://workspace/ws?view=github', { features: old, tynnClosed }));
            expect($('[data-issue-watch-line]')?.textContent).toContain('it may be out of date.');
            expect($('[data-issue-watch-line]')?.textContent?.includes('Refresh')).toBe(says);
        }
    });

    it('after a delete that left the agent in Tynn the window says so until it is closed', async () => {
        const words = leftInTynnWords('atlas'), left = { kind: 'left', reason: words } as const;
        expect(words).toBe('atlas is off this computer now; it stays in Tynn, and the owner of this computer can mount it again.');
        expect(noticeStays(left)).toBe(true);
        await draw(shell('genie://dashboard', { features: github, dockNotice: left }));
        expect($('[data-dock-notice="left"]')?.textContent).toContain(words);
        expect($('[data-dock-notice="left"] .truncate')).toBeNull();
        const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'App.tsx'), 'utf8');
        expect(app).toContain("if (r.plan.inTynn) sayOnDock({ kind: 'left', reason: leftInTynnWords(");
    });

    it('Settings, Tynn: that it is signed in is read, not who; signing in and out is its owner’s', async () => {
        const tynn = { host: 'https://tynn.example.com', user: { name: 'Someone', email: 'someone@example.com' }, signInUrl: null, message: null, tooOld: null };
        const block = (user: typeof tynn.user | null, ownersOnly: boolean) => draw(<TynnBlock integrations={{ keyring: null, keyringNotice: null, tynnSignedIn: user !== null, tynn: { ...tynn, user } } as never} onAction={async () => undefined as never} ownersOnly={ownersOnly} />);
        for (const user of [tynn.user, null]) {
            await block(user, true);
            expect([...host.querySelectorAll('button, input')]).toEqual([]);
            expect(host.textContent).toContain('Only the owner of this computer signs it in to Tynn or out.');
            expect(host.textContent).toContain(user === null ? 'This computer is not signed in to Tynn.' : 'This computer is signed in to Tynn.');
            expect(host.textContent).not.toMatch(/Someone|someone@/);
            await block(user, false);
            expect(host.querySelectorAll('button').length, 'CONTROL').toBeGreaterThan(0);
        }
    });

    it('the agents of a workspace: Restore and Archive are offered only where Tynn may be used', () => {
        const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'App.tsx'), 'utf8');
        expect(app).toContain('resolvedBridge.workspaces.restoreAgent && tynnClosed === null ?');
        expect(app).toContain('canArchive: tynnClosed === null');
    });

    it('an agent’s page, here and on a phone, says whose it is', () => {
        const src = (path: string) => readFileSync(join(__dirname, '..', 'src', 'renderer', path), 'utf8');
        expect(src('App.tsx').split('ownersOnlyThere(remote.state)')).toHaveLength(3);
        for (const page of ['components/AgentView.tsx', 'components/MobileShell.tsx']) for (const strip of ['TynnKeyStrip', 'TynnSyncStrip']) expect(src(page), `${page} ${strip}`).toMatch(new RegExp(`<${strip} [^\n]*ownersOnly=`));
    });
});
