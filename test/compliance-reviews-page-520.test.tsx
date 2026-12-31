// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { reviewerOf } from '../src/core/compliance/review-rules.js';
import type { NotAClaim } from '../src/core/compliance/types.js';
import { waitingHere, type ComplianceBridge } from '../src/core/compliance-view.js';
import { ComplianceBody, ComplianceTab } from '../src/renderer/components/CompliancePage.js';
import { answerWaiting } from '../src/renderer/deck-answer.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { KeptPlace, KeptTabs } from '../src/renderer/kept-tabs.js';
import { complianceBridge } from './support/compliance-bridge.js';
import { GAP, TWO } from './support/review-flows.js';
import { findings, reviews, TODAY, type Reviews, type ReviewsOver } from './support/reviews.js';
import { reads } from './helpers/painted-contrast.js';

/*
 * TYNN #520, ON THE PAGE: run a review, watch it, stop it, read what it found and what changed, and the guides one click down.
 * The page is drawn on a real host that runs the reviews (support/reviews.ts); the agents' sessions are the test's.
 */
vi.mock('../src/core/builtin-flows.js', async (original) => {
    const real = await original<typeof import('../src/core/builtin-flows.js')>();
    return { ...real, BUILTIN_FLOWS: (await import('./support/review-flows.js')).reviewFlows(real.RUN_AGENT) };
});

/** Words the records themselves declare to be no claim. */
const NOT_CLAIMS = (Object.values(SHIPPED).flat() as { not_claims?: readonly NotAClaim[] }[]).flatMap((r) => r.not_claims ?? []);

let dir: string, box: HTMLDivElement, root: Root | null;
const started: Reviews[] = [];
const genie = async (over: ReviewsOver = {}) => { const g = await reviews(dir, over); started.push(g); return g; };
const bridgeOf = (g: Reviews) => complianceBridge(g.host, g.runs);
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    registerAppIcons();
    dir = await mkdtemp(join(tmpdir(), 'genie-520p-'));
    box = document.createElement('div'); document.body.append(box); root = null;
});
afterEach(async () => { await act(async () => { root?.unmount(); }); root = null; box.remove(); for (const g of started.splice(0)) await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

const draw = async (node: ReactElement) => { root ??= createRoot(box); await act(async () => { root!.render(node); }); };
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 500; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 900)}`);
};
const at = (selector: string) => box.querySelector<HTMLElement>(selector);
const all = (selector: string) => [...box.querySelectorAll<HTMLElement>(selector)];
const click = async (selector: string) => {
    const el = at(selector);
    if (!el) throw new Error(`nothing to click at ${selector}. The page says: ${box.textContent?.slice(0, 900)}`);
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
};
const tab = async (name: 'workspace' | 'runs' | 'findings' | 'guides') => { await click(`[data-compliance-tab="${name}"]`); await until(`${name} is read`, () => at(`[data-compliance-panel="${name}"]`) !== null && at('[data-skeleton]') === null); };
const card = (id = GAP) => `[data-review="${id}"]`;
type Body = Parameters<typeof ComplianceBody>[0];
const page = async (g: Reviews, over: Partial<Body> = {}) => { await draw(<ComplianceBody bridge={bridgeOf(g)} workspaceId="shop" {...over} />); await until('the page is read', () => at('[data-compliance-ready]') !== null); };
const runs = async (g: Reviews, over: Partial<Body> = {}) => { await page(g, over); await tab('runs'); };
const press = async (g: Reviews, action = 'run-review') => { const n = g.prompts.length; await click(`${card()} [data-action="${action}"]`); await until('it runs', () => g.prompts.length > n && at(`${card()} [data-review-running]`) !== null); };
/** The workspaces' Compliance tabs, as the window keeps them (Tynn #1290); `null`: the person is elsewhere. */
const inTheWindow = (bridge: ComplianceBridge) => (id: string | null) => <KeptTabs keep={() => true} draw={(one) => <ComplianceTab bridge={bridge} workspaceId={one} />}>{id === null ? <p>elsewhere</p> : <KeptPlace key={id} id={id} />}</KeptTabs>;
const LIST = { id: 'CTRL-GOV-01', state: 'seen', text: 'A list is kept in docs/services.md' } as const;
const one = findings('gap-review', LIST);
const reports = (...found: Parameters<typeof findings>[1][][]) => async (g: Reviews) => { for (const f of found) expect(await g.host.writeReport('shop', JSON.parse(findings('gap-review', ...f)))).toMatchObject({ ok: true }); };

describe('a review goes to an agent that can do one on this system (Tynn #1551)', () => {
    const NOBODY = 'A review runs in a session that can only read, and Codex cannot be held to that on Windows. An agent on Claude Code can, and this workspace has none.';
    const LARK = 'lark does the reviews here: Codex cannot on Windows.';
    const buttons = () => all('[data-review] [data-action]').map((b) => b.getAttribute('data-action'));
    const times = (words: string) => (box.textContent ?? '').split(words).length - 1;
    const everyCardHasItsButton = () => {
        const cards = all('[data-review]');
        expect(cards.length).toBeGreaterThan(1);
        for (const c of cards) expect(c.querySelector('[data-action="run-review"], [data-action="fill-review"]'), c.getAttribute('data-review')!).not.toBeNull();
    };

    it('the default agent cannot and another can: that one does it, every review has its button, and the page says who once', async () => {
        const g = await genie({ provider: 'codex' });
        await runs(g);
        everyCardHasItsButton();
        expect([at('[data-reviews-by]')?.textContent, times(LARK), at('[data-reviews-cannot]')]).toEqual([LARK, 1, null]);
        // Above the reviews, and in none of them.
        expect(at('[data-reviews-by]')!.compareDocumentPosition(at('[data-review]')!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
        expect(at(`${card()} [data-action="run-review"]`)!.getAttribute('title')).toMatch(/^lark looks at the repo/);
        await press(g);
        expect(g.prompts.map((p) => p.to)).toEqual(['agent-lark']);
        expect(at(`${card()} [data-review-running]`)!.textContent).toContain('lark');
    });

    it.each([['claude', 'win32'], ['codex', 'linux'], ['claude', 'linux']] as const)('the default agent can (%s on %s): it does it, and nothing is said', async (provider, platform) => {
        const g = await genie({ provider, platform });
        await runs(g);
        everyCardHasItsButton();
        expect([at('[data-reviews-by]'), at('[data-reviews-cannot]')]).toEqual([null, null]);
        await press(g);
        expect(g.prompts.map((p) => p.to)).toEqual(['agent-wren']);
    });

    it('no agent can: the page says so once, above the reviews, and has no button that could only be refused', async () => {
        const g = await genie({ provider: 'codex', second: 'codex' });
        await runs(g);
        expect(all('[data-review]').length).toBeGreaterThan(1);
        expect([at('[data-reviews-cannot]')?.textContent, times(NOBODY), buttons()]).toEqual([NOBODY, 1, []]);
        expect(at('[data-reviews-cannot]')!.compareDocumentPosition(at('[data-review]')!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
        // Asked another way, the host refuses it itself.
        expect(await g.host.runAsPerson('shop', GAP, 'person')).toMatchObject({ ok: false, reason: expect.stringContaining(NOBODY) });
        expect(g.prompts).toEqual([]);
    });

    it('the one that can is removed while the page is open: the press starts nothing with one that cannot, and says why', async () => {
        const g = await genie({ provider: 'codex' });
        await runs(g);
        everyCardHasItsButton();
        g.agents.splice(g.agents.findIndex((a) => a.name === 'lark'), 1);
        await click(`${card()} [data-action="run-review"]`);
        await until('it is answered', () => at(`${card()} [data-review-refused]`) !== null);
        expect(at(`${card()} [data-review-refused]`)!.textContent).toContain(NOBODY);
        expect([g.prompts, at('[data-reviews-cannot]')?.textContent, at('[data-reviews-by]'), buttons()]).toEqual([[], NOBODY, null, []]);
    });

    it('and when it was the default agent that can: the press goes to the one that can now', async () => {
        const g = await genie({ provider: 'claude' });
        await runs(g);
        // The agent is another one now, on Codex.
        const wren = g.agents.findIndex((a) => a.name === 'wren');
        g.agents[wren] = { ...g.agents[wren]!, provider: 'codex' };
        await click(`${card()} [data-action="run-review"]`);
        await until('it runs, or is refused', () => at(`${card()} [data-review-running], ${card()} [data-review-refused]`) !== null);
        expect(at(`${card()} [data-review-refused]`)?.textContent ?? 'not refused').toBe('not refused');
        expect(g.prompts.map((p) => p.to)).toEqual(['agent-lark']);
        expect(at('[data-reviews-by]')?.textContent).toBe(LARK);
    });

    it('an agent that asks for one itself still gets the present answer', async () => {
        const g = await genie({ provider: 'codex' });
        expect(await g.host.run('shop', GAP, { id: 'agent-wren', name: 'wren' }, 'agent')).toMatchObject({ ok: false, reason: expect.stringContaining('Codex cannot be held to that on Windows. Ask lark in this workspace, who can run it.') });
        expect(g.prompts).toEqual([]);
    });

    it('a window that only looks has no button, so it is told nothing of who would do it', async () => {
        for (const second of ['claude', 'codex'] as const) {
            const g = await genie({ provider: 'codex', second });
            await runs(g, { readOnly: 'Only looking here.' });
            expect([at('[data-reviews-by]'), at('[data-reviews-cannot]'), buttons()]).toEqual([null, null, []]);
        }
    });

    it('who does it: the default agent if it can, else the first of the workspace that can', () => {
        const [cedar, juniper, lark] = [{ id: '1', name: 'cedar', provider: 'codex' }, { id: '2', name: 'juniper', provider: 'claude' }, { id: '3', name: 'lark', provider: 'claude' }];
        expect(reviewerOf('1', [cedar, juniper, lark], 'win32')).toEqual({ id: '2', name: 'juniper', instead: 'juniper does the reviews here: Codex cannot on Windows.', cannot: null });
        expect(reviewerOf('1', [cedar, juniper, lark], 'darwin')).toMatchObject({ id: '2', instead: 'juniper does the reviews here: Codex cannot on macOS.' });
        expect(reviewerOf('3', [cedar, juniper, lark], 'win32')).toEqual({ id: '3', name: 'lark', instead: null, cannot: null });
        expect(reviewerOf('1', [cedar, juniper], 'linux')).toEqual({ id: '1', name: 'cedar', instead: null, cannot: null });
        expect(reviewerOf('1', [cedar], 'win32')).toEqual({ id: '1', name: 'cedar', instead: null, cannot: NOBODY });
        // The default agent is gone, or there is none: the first that can, and nothing to say of another.
        for (const none of ['9', null]) expect(reviewerOf(none, [cedar, juniper], 'win32')).toEqual({ id: '2', name: 'juniper', instead: null, cannot: null });
        expect(reviewerOf(null, [cedar], 'win32')).toEqual({ id: '1', name: 'cedar', instead: null, cannot: NOBODY });
        expect(reviewerOf(null, [], 'win32')).toBeNull();
    });

    it('Genie asks that of the workspace\'s agents as they are then', () => {
        const host = readFileSync(join(__dirname, '..', 'src/main/genie-host.ts'), 'utf8');
        expect(host).toContain('agentFor: (workspaceId) => reviewerOf(hostRegistry.defaultAgentOf(workspaceId), hostRegistry.listAgents().filter((a) => a.workspaceId === workspaceId), process.platform)');
    });
});

describe('four tabs, and the first is this workspace', () => {
    it('This workspace, Runs, Findings, Guides; it opens on what applies, never on the guides, and each workspace is on the one the person left it on', async () => {
        const g = await genie();
        const surface = inTheWindow(bridgeOf(g));
        await draw(surface('shop'));
        await until('it is read', () => at('[data-compliance-ready="shop"]') !== null);
        expect(all('[role="tab"]').map((t) => [t.textContent, t.getAttribute('aria-selected')])).toEqual([['This workspace', 'true'], ['Runs', 'false'], ['Findings', 'false'], ['Guides', 'false']]);
        expect(at('[data-compliance-next]')).not.toBeNull();
        expect(at('[data-guide]')).toBeNull();
        await tab('runs');
        expect(at('[data-compliance-next]')).toBeNull();
        await draw(surface('other'));
        await until('the other', () => at('[data-compliance-ready="other"]') !== null);
        expect(at('[data-compliance-tab="workspace"]')!.getAttribute('aria-selected')).toBe('true');
        await draw(surface('shop'));
        expect([at('[data-compliance-ready]')!.getAttribute('data-compliance-ready'), at('[data-compliance-tab="runs"]')!.getAttribute('aria-selected')]).toEqual(['shop', 'true']);
        expect(at(card())).not.toBeNull();
    });

    it('what waits for a person is above every tab', async () => {
        const g = await genie({ files: { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) } });
        const show = () => <ComplianceBody bridge={bridgeOf(g)} workspaceId="shop" waiting={waitingHere(g.held.items(), 'shop')} onAnswerWaiting={async (item, id) => { await g.door.answer(item.id, id); return { state: 'done' }; }} />;
        // Never an `act` that nobody awaits: it stays open for ever, and nothing is drawn any more in the tests after it.
        g.held.onChange(() => { act(() => { root?.render(show()); }); });
        await draw(show());
        await until('the page is read', () => at('[data-compliance-ready]') !== null);
        await tab('runs');
        await press(g);
        g.reply('wren', one);
        await until('the warning', () => at('[data-compliance-waiting]') !== null);
        await until('the run says so', () => at(`${card()} [data-review-ended="waits"]`) !== null);
        // Its words are read without effort on the card, in both themes (WCAG 1.4.3).
        for (const theme of ['light', 'dark'] as const) expect(reads(at(`${card()} [data-review-ended="waits"]`)!, theme, 'var(--surface)', []), theme).toBeGreaterThanOrEqual(4.5);
        await click('[data-waiting-option="write"]');
        await until('the report is there', () => at(`${card()} [data-action="open-report"]`) !== null);
        expect(at('[data-compliance-waiting]')).toBeNull();
    });

    it('what became of the answer is said in the part it was given in, and goes when another part is opened', async () => {
        const g = await genie({ files: { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) } });
        const settled = () => at('[data-compliance-settled="write"]')?.textContent ?? null;
        const show = () => <ComplianceBody bridge={bridgeOf(g)} workspaceId="shop" waiting={waitingHere(g.held.items(), 'shop')} onAnswerWaiting={async (item, id) => { await g.door.answer(item.id, id); return { state: 'done' }; }} />;
        g.held.onChange(() => { act(() => { root?.render(show()); }); });
        await draw(show());
        await until('the page is read', () => at('[data-compliance-ready]') !== null);
        await tab('runs');
        await press(g);
        g.reply('wren', one);
        await until('the warning', () => at('[data-compliance-waiting]') !== null);
        await click('[data-waiting-option="write"]');
        await until('it is said', () => settled() !== null);
        expect(settled()).toBe('Saved. Git will commit these files.');
        await until('the report is there', () => at(`${card()} [data-action="open-report"]`) !== null);
        // Opening the report is opening another part.
        await click(`${card()} [data-action="open-report"]`);
        await until('the report', () => at('[data-report]') !== null);
        expect(settled()).toBeNull();
        await tab('guides');
        expect(settled()).toBeNull();
        await tab('runs');
        expect(settled()).toBeNull();
    });

    it('an answer still on its way when the person opens another part is said where it was given, once they are back', async () => {
        const g = await genie({ files: { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) } });
        let go!: () => void;
        const gate = new Promise<void>((r) => { go = r; });
        const settled = () => at('[data-compliance-settled="write"]') !== null;
        const show = () => <ComplianceBody bridge={bridgeOf(g)} workspaceId="shop" waiting={waitingHere(g.held.items(), 'shop')} onAnswerWaiting={async (item, id) => { await gate; await g.door.answer(item.id, id); return { state: 'done' }; }} />;
        g.held.onChange(() => { act(() => { root?.render(show()); }); });
        await draw(show());
        await until('the page is read', () => at('[data-compliance-ready]') !== null);
        await tab('runs');
        await press(g);
        g.reply('wren', one);
        await until('the warning', () => at('[data-compliance-waiting]') !== null);
        await click('[data-waiting-option="write"]');
        await tab('guides');
        expect(at('[data-compliance-waiting]')).not.toBeNull();
        go();
        await until('nothing waits', () => at('[data-compliance-waiting]') === null);
        await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
        expect(settled()).toBe(false);
        await tab('runs');
        expect(settled()).toBe(true);
        await tab('findings');
        await tab('runs');
        expect(settled()).toBe(false);
    });

    it('a report not saved on another machine, then "Add to .gitignore" pressed on a page that has not heard: it was answered elsewhere, and the run says how it ended', async () => {
        const g = await genie({ files: { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) } });
        // It hears of nothing by itself, neither of its runs nor of what waits.
        const deaf: ComplianceBridge = { ...bridgeOf(g), onRuns: () => () => {} };
        const answer = (item: { id: string }, id: string) => answerWaiting({ act: async (action) => { const { item: on, optionId } = action as unknown as { item: { id: string }; optionId: string }; await g.door.answer(on.id, optionId); return EMPTY_FEATURES; } }, item as never, id);
        await page(g, { bridge: deaf });
        expect(await deaf.run('shop', GAP)).toEqual({ ok: true });
        await until('it runs', () => g.prompts.length === 1);
        g.reply('wren', one);
        await vi.waitFor(async () => { expect((await g.runs.of('shop'))[0]!.end?.kind).toBe('waits'); });
        const old = waitingHere(g.held.items(), 'shop')!;
        await page(g, { bridge: deaf, waiting: old, onAnswerWaiting: answer });
        await tab('runs');
        await until('the run waits', () => at(`${card()} [data-review-ended="waits"]`) !== null);
        expect(await answer(old, 'drop')).toEqual({ state: 'done' });
        await click('[data-waiting-option="ignore"]');
        await until('the item is gone', () => at('[data-compliance-waiting]') === null);
        expect(at('[data-compliance-settled]')).toBeNull();
        expect(at('[data-compliance-elsewhere]')!.textContent).toMatch(/already answered somewhere else/);
        await until('how the run ended', () => at(`${card()} [data-review-ended="no_report"]`) !== null);
        expect(at(`${card()} [data-review-ended]`)!.textContent).toBe('A person chose not to save its report.');
        expect(at('[role="alert"]')).toBeNull();
        expect([existsSync(join(dir, 'shop', '.gitignore')), existsSync(join(dir, 'shop', '.ai'))]).toEqual([false, false]);
    });
});

describe('a review, from Run to its report', () => {
    it('Run shows its progress, what it is on and who does it; when it ends its report is one click away', async () => {
        const g = await genie();
        await runs(g);
        expect(at(card())!.textContent).toContain('Gap review');
        expect(at(`${card()} [data-action="run-review"]`)!.textContent).toBe('Run');
        await press(g);
        const running = at(`${card()} [data-review-running]`)!;
        expect(running.querySelector('[role="progressbar"]')).not.toBeNull();
        expect(running.textContent).toMatch(/wren/);
        expect(at(`${card()} [data-action="run-review"]`)).toBeNull();
        g.reply('wren', one);
        await until('its report', () => at(`${card()} [data-action="open-report"]`) !== null);
        expect(at(`${card()} [data-action="open-report"]`)!.textContent).toContain(TODAY);
        expect(at(`${card()} [data-review-running]`)).toBeNull();
        await click(`${card()} [data-action="open-report"]`);
        await until('the report', () => at(`[data-report="${TODAY}-gap-review"]`) !== null);
        expect(at('[data-compliance-tab="findings"]')!.getAttribute('aria-selected')).toBe('true');
        // What the repo shows is closed in a first report; its detail is one click away (Tynn #516).
        expect(at('[data-finding="CTRL-GOV-01"]')!.textContent).toContain('Seen in the repo');
        expect(at('[data-finding="CTRL-GOV-01"]')!.textContent).not.toContain('A list is kept in docs/services.md');
        await click('[data-finding="CTRL-GOV-01"] [data-action="toggle-finding"]');
        expect(at('[data-finding="CTRL-GOV-01"]')!.textContent).toContain('A list is kept in docs/services.md');
    });

    it('reports of one day have the same names wherever they are named, and a run of this Genie has its time', async () => {
        const g = await genie();
        const folder = join(dir, 'shop', '.ai', 'compliance', 'reports');
        await runs(g);
        for (const n of [1, 2]) { await press(g); g.reply('wren', one); await until(`report ${n}`, () => all('[data-run-end="report"]').length === n); }
        const button = (within: string) => all(`${within} [data-action="open-report"]`).map((b) => b.textContent);
        expect(button(card())).toEqual([`Report of ${TODAY} (2)`]);
        expect(button('[data-run]')).toEqual([`Report of ${TODAY} (2)`, `Report of ${TODAY}`]);
        // One that came with the repo: its day is all that is known of it.
        await writeFile(join(folder, '2026-12-01-gap-review.md'), await readFile(join(folder, `${TODAY}-gap-review.md`), 'utf8'));
        await tab('guides'); await tab('runs');
        await until('the third', () => all('[data-run]').length === 3);
        const said = at('[data-react-fancy-timeline]')!.textContent!;
        for (const run of await g.runs.of('shop')) {
            const d = new Date(run.started), two = (v: number) => String(v).padStart(2, '0');
            expect(said).toContain(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}Gap review`);
        }
        expect(said).toContain('2026-12-01Gap review');
        // In Findings: its name, and that of the one it is compared with.
        await press(g); g.reply('wren', one);
        await until('the fourth', () => all('[data-run]').length === 4);
        await tab('findings');
        await until('the third of the day', () => at(`[data-report="${TODAY}-gap-review.3"]`) !== null);
        expect(at('[data-report] h2')!.textContent).toBe(`Gap review, ${TODAY} (3)`);
        expect(at('[data-report-since]')!.textContent).toBe(`Nothing changed since the last one, of ${TODAY} (2).`);
    });

    it('with more than one step it says which, and goes on by itself', async () => {
        const g = await genie();
        await runs(g);
        await click(`${card(TWO)} [data-action="run-review"]`);
        await until('step one', () => /Step 1 of 2/.test(at(`${card(TWO)} [data-review-running]`)?.textContent ?? ''));
        await until('the prompt', () => g.prompts.length === 1);
        g.reply('wren', 'x');
        await until('step two', () => /Step 2 of 2/.test(at(`${card(TWO)} [data-review-running]`)?.textContent ?? ''));
        expect(at(`${card(TWO)} [role="progressbar"]`)!.getAttribute('aria-valuenow')).toBe('1');
    });

    it.each([
        [{ found: 1, asked: 26, waits: true as const }, 'The repo shows the answer to one question. Not saved yet: that waits for a person. Genie asks you the other 26.', 'text-[var(--warning-text)]'],
        [{ found: 3, asked: 1, not_saved: 'A person chose not to save that.' }, 'The repo showed the answers to 3 questions. A person chose not to save that. Genie asks you the other one.', 'text-[var(--fg-2)]'],
    ] as const)('a review whose answers are not saved never says that the repo answered: %j', async (how, words, colour) => {
        const g = await genie();
        g.runs.end(g.runs.begin('shop', { flow: GAP, title: 'Gap review', by: 'person', agent: 'wren' }, 1), { kind: 'answers', ...how });
        await runs(g);
        await until('its end', () => at('[data-run-end="answers"]') !== null);
        expect(at(`${card()} [data-review-ended="answers"]`)!.textContent).toBe(words);
        expect(at(`${card()} [data-review-ended="answers"]`)!.className).toContain(colour);
        expect(at('[data-run-end="answers"]')!.textContent).toContain(words);
        expect(box.textContent).not.toContain('The repo answered');
    });

    it.each([[1, 26, 'The repo answered one question. Genie asks you the other 26.'], [3, 1, 'The repo answered 3 questions. Genie asks you the other one.'], [0, 27, 'The repo alone answered nothing. Genie asks you the other 27.'], [2, 0, 'The repo answered 2 questions.']])('one that hands in answers says how many (%i, %i), as no warning and with no report', async (found, asked, words) => {
        const g = await genie();
        g.runs.end(g.runs.begin('shop', { flow: GAP, title: 'Gap review', by: 'person', agent: 'wren' }, 1), { kind: 'answers', found, asked });
        await runs(g);
        const said = at(`${card()} [data-review-ended="answers"]`)!;
        expect([said.textContent, /warning/.test(said.className)]).toEqual([words, false]);
        expect(at(`${card()} [data-action="open-report"]`)).toBeNull();
        expect(at('[data-run-end="answers"]')!.textContent).toContain(words);
    });

    it('Stop stops it: it says a person did, there is no report, and it can be run again', async () => {
        const g = await genie();
        await runs(g);
        await press(g);
        await click(`${card()} [data-action="stop-review"]`);
        await until('it is stopped', () => at(`${card()} [data-review-ended="stopped"]`) !== null);
        expect(at(`${card()} [data-review-ended]`)!.textContent).toMatch(/A person stopped it.*no report/);
        expect(at(`${card()} [data-action="open-report"]`)).toBeNull();
        expect(all('[data-run-end]').map((r) => r.getAttribute('data-run-end'))).toEqual(['stopped']);
        expect(existsSync(join(dir, 'shop', '.ai'))).toBe(false);
        expect(at(`${card()} [data-action="run-review"]`)!.textContent).toBe('Run again');
        await tab('findings');
        expect(at('[data-report]')).toBeNull();
    });

    it('stopped on another machine, then Stop pressed on a page that has not heard: that is no error, it says how the run ended, and it is not said of the next run', async () => {
        const g = await genie();
        const deaf: ComplianceBridge = { ...bridgeOf(g), onRuns: () => () => {} };
        await runs(g, { bridge: deaf });
        await press(g);
        expect(await deaf.stop('shop', (await g.runs.of('shop'))[0]!.id)).toEqual({ ok: true });
        await vi.waitFor(async () => { expect((await g.runs.of('shop'))[0]!.end?.kind).toBe('stopped'); });
        await click(`${card()} [data-action="stop-review"]`);
        await until('it says so', () => at(`${card()} [data-review-refused]`) !== null);
        const said = at(`${card()} [data-review-refused]`)!;
        expect(said.textContent).toMatch(/not running any more/);
        expect([said.getAttribute('role'), /danger/.test(said.className)]).toEqual(['status', false]);
        expect(at(`${card()} [data-review-ended="stopped"]`)!.textContent).toMatch(/A person stopped it/);
        expect(at(`${card()} [data-action="run-review"]`)!.textContent).toBe('Run again');
        // Another run, started elsewhere: it is running, and the page does not say that it is not.
        expect(await deaf.run('shop', GAP)).toEqual({ ok: true });
        await until('the next one runs', () => g.prompts.length === 2);
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        await until('it shows', () => at(`${card()} [data-review-running]`) !== null);
        expect(at(`${card()} [data-review-refused]`)).toBeNull();
    });

    it('a Stop that did not go through while it runs is an error, and stays with that run', async () => {
        const g = await genie();
        await runs(g, { bridge: { ...bridgeOf(g), stop: async () => { throw new Error('The connection was lost.'); } } });
        await press(g);
        await click(`${card()} [data-action="stop-review"]`);
        await until('why', () => at(`${card()} [data-review-refused]`) !== null);
        expect(at(`${card()} [data-review-refused]`)!.textContent).toBe('The connection was lost.');
        expect(at(`${card()} [data-review-refused]`)!.getAttribute('role')).toBe('alert');
        expect(at(`${card()} [data-action="stop-review"]`)!.textContent).toBe('Stop');
    });

    it('one that failed says why and offers Retry, and Retry runs it', async () => {
        const g = await genie();
        await runs(g);
        await press(g);
        g.reply('wren', 'I looked around.');
        await until('it failed', () => at(`${card()} [data-review-ended="no_report"]`) !== null);
        expect(at(`${card()} [data-review-ended]`)!.textContent).toMatch(/not a report/);
        const retry = at(`${card()} [data-action="run-review"]`)!;
        expect(retry.textContent).toBe('Retry');
        await press(g);
        expect(at(`${card()} [data-review-ended]`)).toBeNull();
        g.reply('wren', one);
        await until('its report', () => at(`${card()} [data-action="open-report"]`) !== null);
        expect(at(`${card()} [data-action="run-review"]`)!.textContent).toBe('Run again');
    });

    it('one that Genie stopped under says so at the next start, opens no report, and Run again runs it', async () => {
        const first = await genie();
        await runs(first);
        await press(first);
        await first.runs.flushed();
        await act(async () => { root!.unmount(); }); root = null;
        const next = await genie();
        await runs(next);
        await until('it says so', () => at(`${card()} [data-review-ended="interrupted"]`) !== null);
        expect(at(`${card()} [data-review-ended]`)!.textContent).toMatch(/Genie stopped while it was under way.*no report/);
        expect(all('[data-run-end]').map((r) => r.getAttribute('data-run-end'))).toEqual(['interrupted']);
        expect(at(`${card()} [data-review-running]`)).toBeNull();
        expect(at('[data-action="open-report"]')).toBeNull();
        expect(at(`${card()} [data-action="run-review"]`)!.textContent).toBe('Run again');
        await press(next);
        next.reply('wren', one);
        await until('its report', () => at(`${card()} [data-action="open-report"]`) !== null);
        expect(all('[data-run-end]').map((r) => r.getAttribute('data-run-end'))).toEqual(['report', 'interrupted']);
    });

    it('the history says how each ended, a run without a report with its reason, and opens a report', async () => {
        const g = await genie();
        await runs(g);
        await press(g); g.reply('wren', 'no');
        await until('it failed', () => at(`${card()} [data-review-ended]`) !== null);
        await press(g); g.reply('wren', one);
        await until('two', () => all('[data-run-end]').length === 2);
        expect(all('[data-run-end]').map((r) => r.getAttribute('data-run-end'))).toEqual(['report', 'no_report']);
        expect(all('[data-run-end]')[1]!.textContent).toMatch(/Gap review.*not a report/);
        expect(at('[data-react-fancy-timeline]')).not.toBeNull();
        await click('[data-run-end="report"] [data-action="open-report"]');
        await until('the report', () => at(`[data-report="${TODAY}-gap-review"]`) !== null);
    });

    it.each([
        ['no hosting', "Genie's hosting did not start on this machine, so Genie cannot tell whether this workspace is trusted, and this review does not start. Restart Genie. Nothing was run."],
        ['unknown', 'Genie does not know this workspace, so this review does not start. Nothing was run.'],
    ] as const)('where Genie has nothing to go by (%s), the page says so, and never to try again in a moment', async (trust, words) => {
        const g = await genie({ trust });
        await runs(g);
        await click(`${card()} [data-action="run-review"]`);
        await until('why', () => at(`${card()} [data-review-refused]`) !== null);
        expect(at(`${card()} [data-review-refused]`)!.textContent).toBe(words);
        expect(g.prompts).toEqual([]);
    });

    it('a run refused says why there and then, and a press while it starts is one run', async () => {
        const g = await genie({ trust: 'untrusted' });
        await runs(g);
        await click(`${card()} [data-action="run-review"]`);
        await until('why', () => at(`${card()} [data-review-refused]`) !== null);
        expect(at(`${card()} [data-review-refused]`)!.textContent).toMatch(/not trusted/);
        await act(async () => { root!.unmount(); }); root = null;
        const h = await genie();
        let pressed = 0, go!: () => void;
        const gate = new Promise<void>((r) => { go = r; });
        const slow: ComplianceBridge = { ...bridgeOf(h), run: async (ws, flow) => { pressed += 1; await gate; return bridgeOf(h).run(ws, flow); } };
        await runs(h, { bridge: slow });
        await click(`${card()} [data-action="run-review"]`);
        expect(at(`${card()} [data-action="run-review"]`)!.getAttribute('aria-busy')).toBe('true');
        await click(`${card()} [data-action="run-review"]`);
        expect(pressed).toBe(1);
        go();
        await until('it runs', () => at(`${card()} [data-review-running]`) !== null);
    });

    it('a guest\'s run says so, while it runs and in the history, in words that read right', async () => {
        const g = await genie();
        await runs(g, { bridge: complianceBridge(g.host, g.runs, { isOwner: false, workspaceId: 'shop' }) });
        await press(g);
        expect(at(`${card()} [data-review-running]`)!.textContent).toMatch(/started by a guest$/);
        g.reply('wren', one);
        await until('it is in the history', () => at('[data-run-end="report"]') !== null);
        expect(at('[data-run-end="report"] p')!.textContent).toBe('Gap reviewa guest');
        // The owner's beside it (control), and an answer's own words are nowhere here.
        await runs(g);
        await press(g);
        expect(at(`${card()} [data-review-running]`)!.textContent).toMatch(/started by a person$/);
        expect(at('[data-compliance-panel="runs"]')!.textContent).not.toMatch(/Answered/);
    });

    it('a workspace without an agent is told that, and has no button that would only fail', async () => {
        const g = await genie({ agent: null });
        await runs(g);
        expect(at('[data-action="run-review"]')).toBeNull();
        expect(at('[data-compliance-panel="runs"]')!.textContent).toMatch(/no agent/);
    });

    it('who only reads sees the runs and reports and can neither run, retry nor stop', async () => {
        const g = await genie();
        await runs(g, { readOnly: 'This link only reads.' });
        await act(async () => { await g.host.runAsPerson('shop', GAP, 'person'); });
        await until('it runs', () => at(`${card()} [data-review-running]`) !== null);
        expect(all('[data-action="run-review"], [data-action="stop-review"]')).toEqual([]);
        await until('the prompt', () => g.prompts.length === 1);
        g.reply('wren', 'no');
        await until('it failed', () => at(`${card()} [data-review-ended]`) !== null);
        expect(all('[data-action="run-review"]')).toEqual([]);
    });

    it('a Genie that brings no review says so, and the history still has what came with the repo', async () => {
        const g = await genie();
        await reports([LIST])(g);
        const bridge: ComplianceBridge = { ...bridgeOf(g), reviews: async (id) => { const r = await g.host.reviews(id); return r.ok ? { ...r, reviews: [] } : r; } };
        await runs(g, { bridge });
        expect(at('[data-reviews-none]')!.textContent).toMatch(/no review yet/);
        expect(all('[data-run-end="report"]')).toHaveLength(1);
    });

    it('an older Genie on the other machine, or a host that does not answer: it says why, and Read again asks again', async () => {
        const g = await genie();
        let down = true;
        const bridge: ComplianceBridge = { ...bridgeOf(g), reviews: async (id) => (down ? { ok: false, reason: 'compliance.reviews is not a bridge method' } : g.host.reviews(id)) };
        await page(g, { bridge });
        await click('[data-compliance-tab="runs"]');
        await until('why', () => at('[data-reviews-failed]') !== null);
        expect(at('[data-reviews-failed]')!.textContent).toMatch(/Update Genie on that machine/);
        down = false;
        await click('[data-reviews-failed] [data-action="read-again"]');
        await until('the reviews', () => at(card()) !== null);
    });
});

describe('kept while the person is elsewhere (Tynn #1290)', () => {
    /** What the page asked its host for, by name. */
    const watched = (g: Reviews) => {
        const asked: string[] = [], real = bridgeOf(g);
        const bridge: ComplianceBridge = { ...real, scope: (id) => { asked.push('scope'); return real.scope(id); }, reviews: (id) => { asked.push('reviews'); return real.reviews(id); }, report: (id, r) => { asked.push('report'); return real.report(id, r); }, guides: (id) => { asked.push('guides'); return real.guides(id); }, record: (id, r) => { asked.push('record'); return real.record(id, r); } };
        return { asked, show: inTheWindow(bridge) };
    };
    const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); await new Promise((r) => setTimeout(r, 20)); });

    it('a review that runs and ends meanwhile asks nothing of the host for a page nobody sees; back on it, its report is there', async () => {
        const g = await genie(), { asked, show } = watched(g);
        await draw(show('shop'));
        await until('it is read', () => at('[data-compliance-ready]') !== null);
        await tab('runs');
        await draw(show(null));
        const before = [...asked];
        await act(async () => { await g.host.runAsPerson('shop', GAP, 'person'); });
        await until('the prompt', () => g.prompts.length === 1);
        g.reply('wren', one);
        await vi.waitFor(async () => { expect((await g.runs.of('shop'))[0]!.end?.kind).toBe('report'); });
        await focus();
        expect(asked).toEqual(before);
        await draw(show('shop'));
        await until('its report', () => at(`${card()} [data-action="open-report"]`) !== null);
        expect(at('[data-compliance-tab="runs"]')!.getAttribute('aria-selected')).toBe('true');
        // CONTROL: seen, it follows what others do and the window coming back into view.
        const seen = asked.length;
        await focus();
        expect(asked.length).toBeGreaterThan(seen);
    });

    it.each([['findings', 'report', '[data-report]'], ['guides', 'guides', '[data-guide]']] as const)('%s too: nothing out of sight, read again on return, and never blank meanwhile', async (name, what, shown) => {
        const g = await genie(), { asked, show } = watched(g);
        await reports([LIST])(g);
        await draw(show('shop'));
        await until('it is read', () => at('[data-compliance-ready]') !== null);
        await tab(name);
        await until('it is there', () => at(shown) !== null);
        await draw(show(null));
        const before = asked.filter((a) => a === what).length;
        await focus();
        expect(asked.filter((a) => a === what)).toHaveLength(before);
        await draw(show('shop'));
        expect(at(shown)).not.toBeNull();
        await until('it is read again', () => asked.filter((a) => a === what).length > before);
    });
});

describe('what a review found', () => {
    const two = reports(
        [{ id: 'CTRL-GOV-01', state: 'not_seen', text: 'No list' }, { id: 'CTRL-GOV-02', state: 'seen', text: 'One owner' }, { id: 'CTRL-IAM-02', state: 'seen', text: 'MFA' }],
        [LIST, { id: 'CTRL-GOV-02', state: 'seen', text: 'One owner' }, { id: 'CTRL-APP-02', state: 'not_assessed', text: 'Who reviews a change?' }],
    );
    const marks = () => all('[data-finding]').map((f) => [f.getAttribute('data-finding'), f.getAttribute('data-change')]);

    it('the last report first: what changed on top, marked and opened, what is the same closed, what is gone named', async () => {
        const g = await genie();
        await two(g);
        await page(g);
        await tab('findings');
        await until('the report', () => at(`[data-report="${TODAY}-gap-review.2"]`) !== null);
        expect(marks()).toEqual([['CTRL-GOV-01', 'changed'], ['CTRL-APP-02', 'new'], ['CTRL-GOV-02', 'same']]);
        const changed = at('[data-finding="CTRL-GOV-01"]')!;
        expect(changed.textContent).toMatch(/Changed.*Not seen in the repo.*Seen in the repo/);
        expect(changed.textContent).toContain('A list is kept');
        expect(at('[data-finding="CTRL-APP-02"]')!.textContent).toMatch(/New.*Who reviews a change\?/);
        expect(at('[data-finding="CTRL-GOV-02"]')!.textContent).not.toContain('One owner');
        await click('[data-finding="CTRL-GOV-02"] [data-action="toggle-finding"]');
        expect(at('[data-finding="CTRL-GOV-02"]')!.textContent).toContain('One owner');
        expect(at('[data-findings-gone]')!.textContent).toContain(SHIPPED.controls.find((c) => c.id === 'CTRL-IAM-02')!.title);
        // It says what it is, and gives no result.
        expect(at('[data-compliance-panel="findings"]')!.textContent).toMatch(/does not say whether/);
        expect(claimsIn(at('[data-compliance-panel="findings"]')!.textContent!)).toEqual([]);
    });

    it('an earlier one can be chosen, and is the first: nothing in it is marked', async () => {
        const g = await genie();
        await two(g);
        await runs(g);
        await click(`[data-run="${TODAY}-gap-review"] [data-action="open-report"]`);
        await until('the first', () => at(`[data-report="${TODAY}-gap-review"]`) !== null);
        expect(marks().map(([, m]) => m)).toEqual([null, null, null]);
        expect(at('[data-report]')!.textContent).toMatch(/first report of this review/);
    });

    it('one whose last cannot be read does not call anything new; one that cannot be read itself offers the file', async () => {
        const g = await genie();
        const folder = join(dir, 'shop', '.ai', 'compliance', 'reports');
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, '2026-12-01-gap-review.md'), 'not a report');
        const opened: string[] = [];
        await page(g, { onOpenFile: (path) => opened.push(path) });
        await tab('findings');
        await until('why', () => at('[data-report-failed]') !== null);
        await click('[data-report-failed] [data-action="open-file"]');
        expect(opened).toEqual(['.ai/compliance/reports/2026-12-01-gap-review.md']);
        await reports([LIST])(g);
        await tab('runs');
        await click(`[data-run="${TODAY}-gap-review"] [data-action="open-report"]`);
        await until('the new one', () => at(`[data-report="${TODAY}-gap-review"]`) !== null);
        expect(marks()).toEqual([['CTRL-GOV-01', null]]);
        expect(at('[data-report]')!.textContent).toMatch(/What changed is not known/);
    });

    it('the file is somebody\'s text: no link, no image and no markup of it is drawn', async () => {
        const g = await genie();
        await reports([LIST])(g);
        const file = join(dir, 'shop', '.ai', 'compliance', 'reports', `${TODAY}-gap-review.md`);
        await writeFile(file, (await readFile(file, 'utf8')).replace('Seen:\n', 'Seen:\n- [press](https://example.com)\n- ![x](https://example.com/x.png)\n- <b>bold</b>\n'));
        await page(g);
        await tab('findings');
        await until('the report', () => at('[data-report]') !== null);
        await click('[data-finding="CTRL-GOV-01"] [data-action="toggle-finding"]');
        expect(all('[data-report] a, [data-report] img, [data-report] b')).toEqual([]);
        expect(at('[data-report]')!.textContent).toMatch(/3 lines.*not shown/);
    });

    it('nobody reviewed it yet: it says that this does not mean nothing is missing, and leads to Runs', async () => {
        const g = await genie();
        await page(g);
        await tab('findings');
        expect(at('[data-findings-none]')!.textContent).toMatch(/No report yet/);
        await click('[data-findings-none] [data-action="go-to-runs"]');
        await until('the runs', () => at(card()) !== null);
    });
});

describe('guides, one click down', () => {
    it('a list by what each is for; one opens with its steps, what needs a go, and how what it names stands here', async () => {
        const g = await genie();
        await g.host.answer('shop', { [SHIPPED.obligations.find((o) => o.id === 'OBL-SOC2')!.questions[0]!.id]: 'yes' }, 'person');
        await page(g);
        await tab('guides');
        expect(all('[data-guide]').map((x) => x.getAttribute('data-guide'))).toEqual(SHIPPED.guides.map((x) => x.id));
        const guide = SHIPPED.guides[0]!;
        await click(`[data-guide="${guide.id}"] [data-action="open-guide"]`);
        await until('its steps', () => all('[data-guide-step]').length === guide.steps.length);
        const steps = all('[data-guide-step]');
        guide.steps.forEach((s, i) => {
            expect(steps[i]!.textContent).toContain(s.title); expect(steps[i]!.textContent).toContain(s.text);
            expect(steps[i]!.querySelector('[data-needs-go]') !== null, s.title).toBe(s.needs_your_go);
        });
        const soc = at('[data-guide-ref="OBL-SOC2"]')!;
        expect(soc.getAttribute('data-standing')).toBe('applies');
        expect(soc.textContent).toContain(SHIPPED.obligations.find((o) => o.id === 'OBL-SOC2')!.title);
        await click('[data-action="all-guides"]');
        expect(all('[data-guide]')).toHaveLength(SHIPPED.guides.length);
    });
});

describe('the page and the host', () => {
    it('it follows what others do: a run started by an agent shows without a press, and another workspace\'s does not', async () => {
        const g = await genie();
        await runs(g);
        await act(async () => { await g.host.run('other', GAP, { id: 'agent-finch', name: 'finch' }); });
        await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
        expect(at('[data-review-running]')).toBeNull();
        await act(async () => { await g.host.run('shop', GAP, { id: 'agent-lark', name: 'lark' }); });
        await until('it shows', () => /lark/.test(at(`${card()} [data-review-running]`)?.textContent ?? ''));
    });

    it('answers a review brought while another part was open are there when the person opens "This workspace" again', async () => {
        const g = await genie();
        await runs(g);
        expect(await g.host.answer('shop', { 'Q-SOC2-ASKED': 'yes' }, 'agent')).toMatchObject({ ok: true });
        await tab('workspace');
        await until('what it decided', () => at('[data-compliance-group="applies"] [data-obligation="OBL-SOC2"]') !== null);
    });

    it('on "This workspace" they show as the review goes on, and a review of another workspace asks nothing here', async () => {
        const g = await genie(), b = bridgeOf(g);
        let asked = 0;
        await page(g, { bridge: { ...b, scope: (id) => { asked += 1; return b.scope(id); } } });
        const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 100)); });
        expect(await g.host.answer('shop', { 'Q-SOC2-ASKED': 'yes' }, 'agent')).toMatchObject({ ok: true });
        await act(async () => { await g.host.run('other', GAP, { id: 'agent-finch', name: 'finch' }); });
        await settle();
        expect(asked).toBe(1);
        await act(async () => { await g.host.run('shop', GAP, { id: 'agent-lark', name: 'lark' }); });
        await until('what it decided', () => at('[data-compliance-group="applies"] [data-obligation="OBL-SOC2"]') !== null);
        await settle();
        await tab('guides');
        const before = asked;
        await act(async () => { g.reply('lark', one); });
        await settle();
        expect(asked, 'on another part nothing is asked for this one').toBe(before);
    });

    it('it reads nothing it does not show: the runs once their tab is open, and not on a timer', async () => {
        const g = await genie();
        const asked: string[] = [];
        const b = bridgeOf(g);
        await page(g, { bridge: { ...b, reviews: (id) => { asked.push('reviews'); return b.reviews(id); }, guides: (id) => { asked.push('guides'); return b.guides(id); } } });
        expect(asked).toEqual([]);
        await tab('runs');
        await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
        expect(asked).toEqual(['reviews']);
        for (const file of ['components/ComplianceReviews.tsx', 'use-reviews.ts']) expect(readFileSync(`src/renderer/${file}`, 'utf8')).not.toMatch(/setInterval/);
    });

    it('on the phone every button is one a thumb hits, and all four tabs are there', async () => {
        const g = await genie();
        await reports([LIST])(g);
        await runs(g, { touch: true });
        for (const b of all('[role="tab"], [data-compliance-panel] button')) expect(b.className, b.textContent ?? '').toContain('min-h-11');
        await tab('findings');
        await until('the report', () => at('[data-report]') !== null);
        for (const b of all('[data-compliance-panel] button')) expect(b.className, b.textContent ?? '').toContain('min-h-11');
    });

    it('says nothing is met, and no text of it does', async () => {
        const g = await genie();
        await reports([LIST])(g);
        await page(g);
        for (const t of ['runs', 'findings', 'guides'] as const) { await tab(t); expect(claimsIn(box.textContent!, NOT_CLAIMS), t).toEqual([]); expect(box.innerHTML).toContain('lucide-'); expect(box.innerHTML).not.toMatch(/--success|bg-green|lucide-(?:circle-|square-|badge-|shield-)?check/); }
    });
});
