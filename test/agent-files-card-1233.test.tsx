// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, useState, type Dispatch, type SetStateAction } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentFilesHealth, agentFilesStepName, agentFilesWhen, type AgentFilesReport } from '../src/core/agent-files-health.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { signedOutGithubView } from '../src/core/github.js';
import type { SyncResult } from '../src/core/integrations.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { hostSays } from '../src/renderer/components/HostButton.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData, type TrustStepView, withAnswer } from '../src/renderer/features.js';
import { useAgentFiles } from '../src/renderer/use-agent-files.js';

/**
 * A WORKSPACE'S SETTINGS SHOW ITS AGENT FILES (Tynn #1233). The card and its Sync now were made for this page, and Settings >
 * Agent MCP sends people to it, but the window never supplied it: a person whose MCP files were not written had no place that
 * said why. The page here is given what the window gives it (use-agent-files.ts), over a host that answers when the test says.
 */
const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m).getTime();
const NOW = Date.now();
const W = '/w/orbit';
const report = (more: Partial<AgentFilesReport> = {}): AgentFilesReport => ({ workspacePath: W, at: NOW, source: 'start', changed: [], failed: [], ...more });
const dataWith = (agentFiles: readonly AgentFilesReport[] | undefined, more: { seq?: number; lastSync?: { workspaceId: string; results: readonly SyncResult[] } | null } = {}): FeatureData => ({
    ...EMPTY_FEATURES, ...(more.seq === undefined ? {} : { seq: more.seq }),
    integrations: { tynnSignedIn: false, tynn: { host: 'https://tynn.ai', user: null, signInUrl: null, message: null }, github: signedOutGithubView(null), gated: [],
        lastSync: more.lastSync ?? null, mcp: { url: null, verified: null }, ...(agentFiles ? { agentFiles } : {}) },
});
const CURSOR = 'Cursor (.cursor/mcp.json)', CLAUDE = 'Claude Code (.mcp.json)', REASON = 'Genie could not read it, so it left it as it is.';
const RESULTS: SyncResult[] = [{ id: 'claude', label: CLAUDE, ok: true }, { id: 'cursor', label: CURSOR, ok: false, error: REASON }];

let root: Root; let box: HTMLElement;
let push: Dispatch<SetStateAction<FeatureData>>;
let sent: FeatureAction[]; let calls: Array<{ settle: (d: FeatureData) => void; fail: (e: Error) => void }>;
const host = { act: (action: FeatureAction) => { sent.push(action); return new Promise<FeatureData>((settle, fail) => { calls.push({ settle, fail }); }); } };
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; sent = []; calls = []; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });

const BASE: WorkspaceOpsProps = { asleep: false, agentCount: 1, removePreview: false, lastOutcome: null,
    onHibernate: () => {}, onWake: () => {}, onPreviewRemove: () => {}, onConfirmRemove: () => {}, onCancelRemove: () => {} };
function Page({ first, id, path, asleep, trustStep }: { first: FeatureData; id: string; path: string; asleep?: boolean; trustStep?: TrustStepView }) {
    const [features, setFeatures] = useState(first);
    push = setFeatures;
    // The window's own way to ask: what is answered is taken when it is the newest (use-features.ts).
    const [asked] = useState(() => ({ act: async (action: FeatureAction) => { const answer = await host.act(action); setFeatures((cur) => withAnswer(cur, answer)); return answer; } }));
    const agentFiles = useAgentFiles(asked, features, { id, path });
    return <Workspace view="settings" workspace={{ id, name: id, path }} terminals={NO_TERMINALS} ops={{ ...BASE, asleep: asleep === true, agentFiles }}
        {...(trustStep ? { trustStep, onTrust: async () => ({ ok: true as const }) } : {})} />;
}
const draw = (first: FeatureData, more: { id?: string; path?: string; asleep?: boolean; trustStep?: TrustStepView } = {}) =>
    act(async () => { root.render(<Page first={first} id="orbit" path={W} {...more} />); });
const card = () => box.querySelector<HTMLElement>('[data-ws-agent-files]');
const sync = () => box.querySelector<HTMLButtonElement>('[data-action="ws-sync-agent-files"]')!;
const press = () => act(async () => { sync().click(); });
const rows = () => [...box.querySelectorAll('[data-agent-file]')].map((el) => [el.getAttribute('data-agent-file'), el.getAttribute('data-ok'), el.textContent]);

describe('the card on a workspace’s Settings', () => {
    it('a file both syncs write has one row, after "Sync now" too (Tynn #1307)', async () => {
        const error = '.gitignore could not be read because another program is using it. Genie left it as it is.';
        const now = [report({ source: 'you', failed: [{ step: 'gitignore', error }] })];
        await draw(dataWith(now));
        await press();
        await act(async () => { calls[0]!.settle(dataWith(now, { lastSync: { workspaceId: 'orbit', results: [{ id: 'gitignore', label: '.gitignore', ok: false, error }] } })); });
        expect(rows().map(([, ok, text]) => [ok, text])).toEqual([['false', `.gitignorenot written${error}`]]);
    });

    it('says when Genie last wrote the files, by whom, and each one that was not written with its reason', async () => {
        await draw(dataWith([report({ workspacePath: '/w/other', changed: ['OTHER.md'] }), report({ failed: [{ step: 'routers', error: 'EACCES' }, { step: CURSOR, error: REASON }] })]));
        expect(card()?.textContent).toContain('2 not written');
        expect(card()!.textContent).toContain('at Genie start · ');
        expect(rows()).toEqual([
            ['routers', 'false', expect.stringMatching(/^AGENTS\.md, CLAUDE\.md and RULES\.md.*EACCES$/)],
            [CURSOR, 'false', expect.stringContaining(REASON)],
        ]);
        expect(card()!.textContent).not.toContain('OTHER.md');
    });

    it('Sync now shows it is working from the click, and is sent once', async () => {
        await draw(dataWith([report()]));
        expect(sync().textContent).toBe('Sync now');
        // Two clicks before anything is drawn: one sync.
        await act(async () => { sync().click(); sync().click(); });
        expect(sent).toEqual([{ kind: 'workspace.syncAgentFiles', workspaceId: 'orbit', workspacePath: W }]);
        expect(sync().textContent).toBe('Syncing…');
        expect(sync().querySelector('.animate-spin')).not.toBeNull();
        expect([sync().disabled, sync().getAttribute('aria-busy')]).toEqual([true, 'true']);
        // Another host push while it runs does not end it.
        await act(async () => { push(dataWith([report()])); });
        expect(sync().textContent).toBe('Syncing…');
        await act(async () => { calls[0]!.settle(dataWith([report({ source: 'you' })], { lastSync: { workspaceId: 'orbit', results: RESULTS } })); });
        expect([sync().textContent, sync().disabled]).toEqual(['Sync now', false]);
    });

    it('asked for in another window, it is under way here too; and it is this workspace’s alone (Tynn #1285)', async () => {
        const at = (workspaceId: string) => act(async () => { hostSays({ featuresAtWork: [pressOfFeature({ kind: 'workspace.syncAgentFiles', workspaceId, workspacePath: W })] }); });
        await draw(dataWith([report()])); await at('orbit');
        expect([sync().textContent, sync().disabled]).toEqual(['Syncing…', true]);
        await at('cargo');
        expect([sync().textContent, sync().disabled]).toEqual(['Sync now', false]);
        await act(async () => { hostSays({ featuresAtWork: [] }); });
    });

    it('then says the result: by you, what was written and what was not, each once', async () => {
        await draw(dataWith([report()], { seq: 1 }));
        await press();
        const after = report({ source: 'you', failed: [{ step: 'skills', error: 'EACCES' }, { step: CURSOR, error: REASON }] });
        await act(async () => { calls[0]!.settle(dataWith([after], { seq: 2, lastSync: { workspaceId: 'orbit', results: RESULTS } })); });
        const said = [['skills', 'false'], [CLAUDE, 'true'], [CURSOR, 'false']];
        expect(card()!.textContent).toContain('by you · ');
        expect(rows().map((r) => r.slice(0, 2))).toEqual(said);
        // The host's next push carries nobody's own result (features-host.ts): what this window asked for stays on the page.
        await act(async () => { push(dataWith([after], { seq: 3 })); });
        expect(rows().map((r) => r.slice(0, 2))).toEqual(said);
        // Genie's own later run is not the click's result.
        await act(async () => { push(dataWith([report()], { seq: 4 })); });
        expect(rows()).toEqual([]);
    });

    it('a sync that did not run says why, and can be tried again', async () => {
        await draw(dataWith([report()]));
        await press();
        await act(async () => { calls[0]!.fail(new Error('the connection to this machine was lost')); });
        expect(box.querySelector('[data-agent-files-problem]')?.textContent).toContain('the connection to this machine was lost');
        expect(sync().disabled).toBe(false);
        await press();
        expect(sent).toHaveLength(2);
        expect(box.querySelector('[data-agent-files-problem]')).toBeNull();
        // Answered too: a sync still under way would be so in the next test's window.
        await act(async () => { calls[1]!.settle(dataWith([report({ source: 'you' })])); });
    });

    it('a reason that is already on a row is not said twice', async () => {
        await draw(dataWith([report()]));
        await press();
        await act(async () => { push(dataWith([report({ source: 'you', failed: [{ step: 'Genie MCP', error: 'still starting' }] })])); calls[0]!.fail(new Error('still starting')); });
        expect(card()!.textContent!.split('still starting')).toHaveLength(2);
    });

    it.each([
        ['not trusted yet', { trustStep: { workspaceId: 'orbit', list: { sites: [], hooks: [], servers: [], gitKeys: [], approvals: [] } } as unknown as TrustStepView }, 'as soon as you trust it'],
        ['hibernated', { asleep: true }, 'while it is hibernated'],
    ])('%s: nothing to press, and why', async (_what, more, why) => {
        await draw(dataWith([]), more);
        expect(card()?.textContent).toContain(why);
        expect(sync().disabled).toBe(true);
    });

    it('another workspace opened meanwhile has its own card: not this one’s work, nor its result', async () => {
        const both = [report(), report({ workspacePath: '/w/cargo', changed: ['CLAUDE.md'] })];
        await draw(dataWith(both));
        await press();
        await draw(dataWith(both), { id: 'cargo', path: '/w/cargo' });
        expect(card()?.textContent).toContain('CLAUDE.md');
        expect(sync().textContent).toBe('Sync now');
        await act(async () => { calls[0]!.settle(dataWith([report({ source: 'you' }), report({ workspacePath: '/w/cargo', source: 'you' })], { lastSync: { workspaceId: 'orbit', results: RESULTS } })); });
        expect(rows()).toEqual([]);
    });

    it('a host too old to say anything of them has no card; one that has not synced yet says so', async () => {
        await draw(dataWith([]));
        expect(card()?.textContent).toContain('Not synced since Genie started.');
        await act(async () => { push(dataWith(undefined)); });
        expect(card()).toBeNull();
    });
});

describe('the window and the host supply it', () => {
    const code = (file: string) => readFileSync(file, 'utf8');
    it('the window gives the workspace page its card', () => {
        const app = code('src/renderer/App.tsx');
        expect(app).toMatch(/const agentFiles = useAgentFiles\(resolvedBridge \? shownHost : undefined, features, workspaceRow, shownAt\);/);
        const ops = app.slice(app.indexOf('const workspaceOps: WorkspaceOpsProps'), app.indexOf('const [opsView, setOpsView]'));
        expect(ops).toMatch(/^ {14}agentFiles,$/m);
    });

    it('every record is told to the window: Genie’s own at start, and one of a sync that failed', async () => {
        let told = 0;
        const health = new AgentFilesHealth(() => { told += 1; });
        await health.run(W, [{ step: 'protocol', run: async () => { throw new Error('EACCES'); } }]);
        expect(told).toBe(1);
        health.config(W, [{ label: 'Genie MCP', ok: false, error: 'still starting' }]);
        expect(told).toBe(2);
        expect(code('src/main/genie-host.ts')).toContain('new AgentFilesHealth(() => featureChanged())');
    });
});

describe('its words', () => {
    it('a step is named by the files it writes; a config file keeps its own name', () => {
        expect(['gitignore', 'dirty', 'protocol', 'routers', 'skills', CURSOR].map(agentFilesStepName)).toEqual(['.gitignore', '.ai/_dirty', '.agents/_genie', 'AGENTS.md, CLAUDE.md and RULES.md', 'Genie’s skills', CURSOR]);
    });

    it('the day is said when it was not today', () => {
        const r = report({ at: at(20, 9, 5) });
        expect(agentFilesWhen(r, at(20, 23, 0))).toBe('at Genie start · 09:05');
        expect(agentFilesWhen(r, at(23, 9, 5))).toBe('at Genie start · 09:05, 20 Dec');
        expect(agentFilesWhen({ ...r, source: 'you' }, at(23, 9, 5))).toBe('by you · 09:05, 20 Dec');
    });
});
