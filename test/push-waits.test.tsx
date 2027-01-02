// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checksAhead, checksWait, CHECKS_UNREAD, FETCH_WAITS, FIRST_COMMIT_WAITS, GIT_CONFIG_UNREAD, gitConfigUnread, GIT_NEEDS_TRUST, leftOutAfter, LEAVES_OUT, liftedByYes, NOTES_WAIT, PULL_WAITS, PUSH_LEFT, PUSH_WAITS, stageWaits, withheldWords } from '../src/core/withheld.js';
import type { SavePreview } from '../src/core/workspace-save.js';
import { emptyWorkspace, pluginOpened } from '../src/core/workspace-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { PluginPane, PanelHostContext } from '../src/renderer/components/PluginPane.js';
import { SaveToRepoDialog } from '../src/renderer/components/SaveToRepoDialog.js';
import { Workspace } from '../src/renderer/components/Workspace.js';

/** A PUSH THAT WAITS FOR THE YES, in the Repository panel: one sentence, the yes beside it, and the push stays the person's own press. */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); document.body.innerHTML = ''; });

const YES = '[data-repo-error] [data-action="trust-workspace"]';
const press = (selector: string) => act(async () => { const e = document.querySelector<HTMLElement>(selector); if (!e) throw new Error(`${selector} is not there`); e.click(); });
const refused = () => document.querySelector('[data-repo-error]')?.textContent ?? null;
const there = (selector: string) => document.querySelector(selector) !== null;
const panel = { pluginId: 'ai.genie.repository', pluginName: 'Repository', id: 'changes', title: 'Repository', fancyComponent: { export: 'RepoChangesPanel' }, props: {} };

/** The panel over a host whose push says `says`, or goes through once that is null. */
function over(first: string | null) {
    const at = { says: first, pushes: 0, yes: 0, lost: false, reads: 0, unread: null as string | null };
    const call = async (what: string) => {
        if (what === 'list') return { ok: true, value: [{ rel: '', name: 'app' }] };
        if (what === 'status' && at.lost) throw new Error('The connection to this computer was lost.');
        if (what === 'status') { at.reads++; return at.unread !== null ? { ok: false, error: at.unread } : { ok: true, value: { branch: 'main', upstream: 'origin/main', changes: [], ahead: 1, behind: 0, detached: false } }; }
        if (what === 'push') { at.pushes++; return at.says === null ? { ok: true, value: null } : { ok: false, error: at.says }; }
        return { ok: true, value: null };
    };
    const bridge = { repo: { call } } as never;
    const draw = (pushWaits: boolean, onTrust?: () => Promise<unknown>, untrusted = pushWaits) => act(async () => {
        root.render(<PanelHostContext.Provider value={bridge}><PluginPane panel={panel as never} workspace={{ id: 'w', path: '/w' }} pushWaits={pushWaits} untrusted={untrusted} onTrust={onTrust} /></PanelHostContext.Provider>);
    });
    return { at, draw, bridge, trust: (answer: unknown = { ok: true }) => async () => { at.yes++; return answer; } };
}

describe('a push that waits for the yes', () => {
    it('says so with the yes beside it, and the yes does not push', async () => {
        const { at, draw, trust } = over(PUSH_WAITS);
        await draw(true, trust());
        expect(refused()).toBeNull();
        await press('[data-action="repo-push"]');
        expect(refused()).toContain(PUSH_WAITS);
        expect(refused()!.split(PUSH_WAITS)).toHaveLength(2);
        at.says = null;
        await press(YES);
        expect([at.yes, at.pushes, refused()]).toEqual([1, 1, null]);
        expect(document.body.textContent).toContain('Trusted. You can push now.');
        await press('[data-action="repo-push"]');
        expect([at.pushes, refused()]).toEqual([2, null]);
    });

    it('where the repository cannot be asked after the yes, that is said, and goes once it can', async () => {
        const { at, draw, trust } = over(PUSH_WAITS);
        await draw(true, trust()); await press('[data-action="repo-push"]');
        at.lost = true; await press(YES);
        expect(refused()).toBe('The connection to this computer was lost.');
        at.lost = false; await press('[data-action="repo-refresh"]');
        expect(refused()).toBeNull();
    });

    it('a yes that could not be saved says why there, and the sentence stays', async () => {
        const { at, draw, trust } = over(PUSH_WAITS);
        await draw(true, trust({ ok: false, reason: 'The disk is full.' }));
        await press('[data-action="repo-push"]');
        await press(YES);
        expect(refused()).toContain(PUSH_WAITS);
        expect(refused()).toContain('The disk is full.');
        expect(at.pushes).toBe(1);
    });

    it('goes when the workspace is trusted by the line at the top', async () => {
        const { at, draw, trust } = over(PUSH_WAITS), onTrust = trust();
        await draw(true, onTrust);
        await press('[data-action="repo-push"]');
        await draw(false, onTrust);
        expect([refused(), at.pushes, at.yes]).toEqual([null, 1, 0]);
    });

    it('goes when nothing of that kind is held back any more, trusted or not', async () => {
        const { draw, trust } = over(PUSH_WAITS), onTrust = trust(); await draw(true, onTrust, true); await press('[data-action="repo-push"]'); expect(refused()).toContain(PUSH_WAITS);
        await draw(false, onTrust, true); expect(refused()).toBeNull();
    });

    it('is only told where the person cannot say yes', async () => {
        const { draw } = over(PUSH_WAITS);
        await draw(true);
        await press('[data-action="repo-push"]');
        expect(refused()).toBe(PUSH_WAITS);
        expect(there(YES)).toBe(false);
    });

    it('CONTROL: another reason is said in git\u2019s words, with no yes beside it, and stays', async () => {
        const { draw, trust } = over('fatal: unable to access'), onTrust = trust();
        await draw(true, onTrust);
        await press('[data-action="repo-push"]');
        await draw(false, onTrust);
        expect(refused()).toBe('fatal: unable to access');
        expect(there(YES)).toBe(false);
    });
});

const BAD = gitConfigUnread('fatal: bad config line 8 in file .git/config\n');
describe('the yes given somewhere else', () => {
    const LIFTED = [['a repository inside that is not staged', stageWaits(['repos/shop'], true)], ['a folder git does not run in', GIT_NEEDS_TRUST], ['settings that could not be read', GIT_CONFIG_UNREAD], ['settings git itself cannot read', BAD]] as const;
    it.each(LIFTED)('takes away what was refused, and the repository is read again: %s', async (_what, words) => {
        const { at, draw, trust } = over(words), onTrust = trust(); await draw(false, onTrust, true); await press('[data-action="repo-push"]');
        expect(refused()).toContain(words); const reads = at.reads;
        await draw(false, onTrust, false); expect([refused(), at.reads - reads, at.pushes, at.yes]).toEqual([null, 1, 1, 0]);
    });
    it('and where the repository itself was not read, it is read then', async () => {
        const { at, draw, trust } = over(null), onTrust = trust(); at.unread = GIT_NEEDS_TRUST; await draw(false, onTrust, true); expect(refused()).toContain(GIT_NEEDS_TRUST);
        at.unread = null; await draw(false, onTrust, false); expect(refused()).toBeNull();
    });
    it('CONTROL what it does not lift stays', async () => {
        const { draw, trust } = over('fatal: unable to access'), onTrust = trust(); await draw(false, onTrust, true); await press('[data-action="repo-push"]');
        await draw(false, onTrust, false); expect(refused()).toBe('fatal: unable to access');
    });
    it.each([['the step at the top', { trustStep: { workspaceId: 'w', changed: false, list: { sites: [], hooks: [], servers: [], gitKeys: [], approvals: [] } } }], ['the line there', { withheld: ['inside'] }], ['what git runs there', { gitRuns: [{ folder: '.', hooks: ['pre-push'], settings: [] }] }]])('the workspace tells the panel, where it was asked by %s', async (_what, asked) => {
        const { bridge, draw: _, trust } = over(GIT_NEEDS_TRUST), onTrust = trust(), state = pluginOpened(emptyWorkspace(), panel.pluginId, panel.id);
        const page = (props: object) => act(async () => { root.render(<PanelHostContext.Provider value={bridge}><Workspace view="terminals" workspace={{ id: 'w', name: 'w', path: '/w' }} terminals={NO_TERMINALS} pluginPanels={[panel as never]} initialState={state} onTrust={onTrust} {...props} /></PanelHostContext.Provider>); });
        await page(asked); await press('[data-action="repo-push"]'); expect(refused()).toContain(GIT_NEEDS_TRUST);
        await page({}); expect(refused()).toBeNull();
    });
});

describe('settings git itself cannot read', () => {
    it('are to be fixed first: the yes is not promised to help, and no button for it stands there', async () => {
        expect(BAD).toBe('Genie could not read this repository’s git settings, so it does not use git here. This has to be fixed first. Git says: fatal: bad config line 8 in file .git/config'); expect(liftedByYes(BAD)).toBe(false);
        const { draw, trust } = over(BAD); await draw(false, trust(), true); await press('[data-action="repo-push"]');
        expect(refused()).toBe(BAD); expect(there('[data-action="trust-workspace"]')).toBe(false);
    });
});

describe('the dialog that saves to the repository', () => {
    const preview = (reason: string | null, plan: SavePreview['plan'] = { ok: true, files: [], backups: [], stampedTo: null }): SavePreview => ({ plan, files: [], upstream: reason === null ? { fetched: true, ref: 'origin/main' } : { fetched: false, ref: 'origin/main', reason }, decisions: [], conflicts: [] });
    const dialog = async (first: SavePreview, can = true) => {
        const at = { now: first, loads: 0, yes: 0 }, load = async () => { at.loads++; return at.now; }, onTrust = async () => { at.yes++; at.now = preview(null); return { ok: true }; };
        await act(async () => { root.render(<SaveToRepoDialog workspaceName="Acme" load={load} save={async () => ({ ok: false, reason: 'not asked for' })} onTrust={can ? onTrust : undefined} onClose={() => {}} />); });
        return at;
    };
    const DIALOG_YES = '[data-save-dialog] [data-action="trust-workspace"]', warning = () => document.querySelector('[data-save-warning]')?.textContent ?? null;
    it.each([['a fetch from a folder', FETCH_WAITS], ['checks at a fetch', checksWait('fetch')], ['a folder git does not run in', GIT_NEEDS_TRUST]])('has the yes beside what waits for it, and looks again after it: %s', async (_what, words) => {
        const at = await dialog(preview(words)); expect(warning()).toContain(words); expect(there(DIALOG_YES)).toBe(true);
        await press(DIALOG_YES); expect([at.yes, at.loads, warning(), there(DIALOG_YES)]).toEqual([1, 2, null, false]);
    });
    it('also where nothing can be saved for want of it', async () => {
        await dialog(preview(null, { ok: false, reason: `Nothing was saved. ${GIT_CONFIG_UNREAD}`, violations: [] })); expect(there('[data-save-refusal]')).toBe(true); expect(there(DIALOG_YES)).toBe(true);
    });
    it.each([['another reason', 'could not resolve host'], ['settings git itself cannot read', BAD]])('CONTROL has none beside %s', async (_what, words) => { await dialog(preview(words)); expect(warning()).toContain(words); expect(there(DIALOG_YES)).toBe(false); });
    it('is only told where the person cannot say yes', async () => { await dialog(preview(FETCH_WAITS), false); expect(warning()).toContain(FETCH_WAITS); expect(there(DIALOG_YES)).toBe(false); });
});

const WAITS = checksAhead(['commit', 'push']);
/** The panel over a repository whose checks wait for the yes: `yes` is what the person has said, and the host answers by it. */
function overChecks(what = WAITS, skips = '') {
    const at = { yes: false, commits: [] as unknown[], pulls: 0 };
    const call = async (op: string, _w: string, _r: string, a?: unknown) => {
        if (op === 'list') return { ok: true, value: [{ rel: '', name: 'app' }] };
        if (op === 'status') return { ok: true, value: { branch: 'main', upstream: 'origin/main', changes: [], ahead: 1, behind: 0, detached: false, ...(at.yes || what === '' ? {} : { waits: what }), ...(at.yes || skips === '' ? {} : { skips }) } };
        if (op === 'commit') { if (!at.yes) return { ok: false, error: checksWait('commit') }; at.commits.push(a); return { ok: true, value: { commit: 'abc' } }; }
        if (op === 'push' && !at.yes) return { ok: false, error: checksWait('push') };
        if (op === 'pull') { at.pulls++; return at.yes ? { ok: true, value: null } : { ok: false, error: checksWait('pull') }; }
        return { ok: true, value: null };
    };
    // The app gives the panel the same one at every draw.
    const host = { repo: { call } } as never;
    const draw = (checksHeld: boolean, onTrust?: () => Promise<unknown>) => act(async () => {
        root.render(<PanelHostContext.Provider value={host}><PluginPane panel={panel as never} workspace={{ id: 'w', path: '/w' }} checksHeld={checksHeld} onTrust={onTrust} /></PanelHostContext.Provider>);
    });
    return { at, draw, trust: async () => { at.yes = true; return { ok: true }; } };
}
const LINE = '[data-repo-waits]', LINE_YES = `${LINE} [data-action="trust-workspace"]`;
const line = () => document.querySelector(LINE)?.querySelector('p')?.textContent ?? null;
const field = () => document.querySelector<HTMLInputElement>('[data-git-commit-composer] input')!;
const type = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text); field().dispatchEvent(new Event('input', { bubbles: true })); });
const commit = () => act(async () => { document.querySelector('[data-git-commit-composer]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

describe('a commit that waits for the yes', () => {
    it('is said above the message before anything is pressed, with the yes beside it', async () => {
        const { draw, trust } = overChecks(); await draw(true, trust);
        expect(line()).toBe('This repository has checks (git hooks) that run when you commit or push. Trust this workspace first.');
        expect(there(LINE_YES)).toBe(true);
        expect(document.querySelector(LINE)!.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(refused()).toBeNull();
    });

    it('pressed all the same: said once, where it stands, and what was typed stays; after the yes the same press commits it', async () => {
        const { at, draw, trust } = overChecks(); await draw(true, trust);
        await type('Say hello'); await commit();
        expect([line(), document.querySelector(LINE)?.getAttribute('role'), refused(), field().value, at.commits]).toEqual([checksWait('commit'), 'alert', null, 'Say hello', []]);
        expect(document.querySelectorAll('[data-action="trust-workspace"]')).toHaveLength(1);
        await press(LINE_YES);
        expect([there(LINE), field().value, at.commits]).toEqual([false, 'Say hello', []]);
        await commit();
        expect([at.commits, field().value]).toEqual([['Say hello'], '']);
    });

    it('goes when the workspace is trusted elsewhere', async () => {
        const { at, draw, trust } = overChecks(); await draw(true, trust); await type('Say hello');
        expect(there(LINE)).toBe(true);
        at.yes = true; await draw(false, trust);
        expect([there(LINE), field().value]).toEqual([false, 'Say hello']);
    });

    it('is only told where the person cannot say yes', async () => {
        const { draw } = overChecks(); await draw(true);
        expect([line(), there(LINE_YES)]).toEqual([WAITS, false]);
    });

    it('what is left out is said there too, once, with one button', async () => {
        const LEFT = leftOutAfter(['pull', 'branch']), { draw, trust } = overChecks('', LEFT); await draw(true, trust);
        expect([line(), there(LINE_YES)]).toEqual([LEFT, true]);
        await press(LINE_YES); expect(there(LINE)).toBe(false);
    });
    it('and beside what waits', async () => {
        const LEFT = leftOutAfter(['pull']), { draw, trust } = overChecks(WAITS, LEFT); await draw(true, trust);
        expect([...document.querySelectorAll(`${LINE} p`)].map((p) => p.textContent)).toEqual([WAITS, LEFT]); expect(document.querySelectorAll(LINE_YES)).toHaveLength(1);
    });
    it('nor is a push that waits said twice', async () => {
        const { draw, trust } = overChecks(); await draw(true, trust); await press('[data-action="repo-push"]');
        expect([line(), document.querySelector(LINE)?.getAttribute('role'), refused()]).toEqual([checksWait('push'), 'alert', null]);
    });

    it('another press that waits says so with the yes beside it, and goes after it', async () => {
        const { at, draw, trust } = overChecks(''); await draw(true, trust);
        expect(there(LINE)).toBe(false);
        await press('[data-action="repo-pull"]');
        expect(refused()).toContain(checksWait('pull'));
        await press(YES);
        expect([at.pulls, refused()]).toEqual([1, null]);
        await press('[data-action="repo-pull"]');
        expect([at.pulls, refused()]).toEqual([2, null]);
    });
});

describe('where the yes lifts it', () => {
    it.each([['a push to a folder', PUSH_WAITS], ['a pull from one', PULL_WAITS], ['a fetch from one', FETCH_WAITS], ['checks at a commit', checksWait('commit')], ['checks that could not be seen', CHECKS_UNREAD], ['settings that could not be read', GIT_CONFIG_UNREAD],
        ['a folder git does not run in', GIT_NEEDS_TRUST], ['a repository inside that has moved on', stageWaits(['repos/shop'], true)], ['several of them', stageWaits(['a', 'b'], false)]])('the words say to trust it and what comes after, and the button is beside them: %s', async (_what, words) => {
        expect(liftedByYes(words)).toBe(true); expect(words).toMatch(/Trust this workspace, then |Once you trust this workspace, it does/);
        const { draw, trust } = over(words); await draw(false, trust()); await press('[data-action="repo-push"]');
        // Checks are said in the line above the message, everything else where a press that failed is.
        expect([document.body.textContent!.split(words).length, document.querySelectorAll('[data-action="trust-workspace"]').length]).toEqual([2, 1]);
    });
    it('CONTROL git’s own words have no button', () => { expect(['fatal: unable to access', 'Nothing is staged, so there is nothing to commit.'].map(liftedByYes)).toEqual([false, false]); });
    it('a repository inside is named, and what became of the other files is said', () => {
        expect(stageWaits(['repos/shop'], true)).toBe('Genie does not stage “repos/shop” here: it is a repository of its own, in a workspace you have not trusted. The other files are staged. Trust this workspace, then stage it again.');
        expect(stageWaits(['a', 'b'], false)).toBe('Genie does not stage “a” or “b” here: each is a repository of its own, in a workspace you have not trusted. Trust this workspace, then stage them again.');
    });
});

describe('what the top of a workspace says', () => {
    it('of a commit or notes that wait, beside what else does; what stands in the Repository panel is not said twice', () => {
        expect(withheldWords(['checks'])).toBeNull();
        expect(withheldWords(['checks', 'inside'])).toBe(LEAVES_OUT);
        expect(withheldWords(['push'])).toBe(PUSH_LEFT);
        expect(withheldWords(['inside', 'notes', 'first-commit'])).toBe(`${LEAVES_OUT} ${FIRST_COMMIT_WAITS} ${NOTES_WAIT}`);
    });
    it('names what is left out, one, two or more', () => {
        expect([leftOutAfter(['pull']), leftOutAfter(['pull', 'branch', 'stage'])]).toEqual([
            'This repository has scripts (git hooks) that run after you pull. Genie leaves them out until you trust this workspace.',
            'This repository has scripts (git hooks) that run after you pull, make a branch or stage. Genie leaves them out until you trust this workspace.']);
    });
    it('names what a person does, one, two or more', () => {
        expect([checksWait('push'), checksAhead(['commit', 'push', 'pull', 'branch'])]).toEqual([
            'This repository has checks (git hooks) that run when you push. Trust this workspace, then push again.',
            'This repository has checks (git hooks) that run when you commit, push, pull or make a branch. Trust this workspace first.']);
    });
});
