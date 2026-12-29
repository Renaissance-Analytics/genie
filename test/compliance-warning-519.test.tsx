// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { waitingHere, type ComplianceBridge } from '../src/core/compliance-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHeld } from '../src/main/compliance-held.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { EMPTY_SNAPSHOT, SERVABLE, type GenieSnapshot } from '../src/renderer/bridge.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { answerWaiting } from '../src/renderer/deck-answer.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { complianceBridge } from './support/compliance-bridge.js';

/*
 * TYNN #519: THE WARNING ON THE PAGE. An answer git would commit to a repo that is public, or not known to be private,
 * waits; the page says so where the person is and does what they choose. Real folders, a real git, the host's real door and
 * the Deck's real answer: the page only draws and presses.
 */

const PUBLIC = 'This repo is public. A gap review committed here publishes its weak spots.';
const PROFILE = '.ai/compliance/profile.json';

let dir: string, folder: string, box: HTMLDivElement, root: Root | null, isPrivate: boolean | null;
let held: ComplianceHeld, door: ComplianceFiles, bridge: ComplianceBridge;
const inShop = (path: string) => join(folder, ...path.split('/'));
const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'pipe' }).toString();
const saved = () => (existsSync(inShop(PROFILE)) ? Object.keys((JSON.parse(readFileSync(inShop(PROFILE), 'utf8')) as { answers: object }).answers).length : 0);
/** What the page asked of the host. A test may end before the host does; its folder goes only after. */
const asked: Promise<unknown>[] = [];
const kept = <A extends unknown[], R>(ask: (...args: A) => Promise<R>) => (...args: A): Promise<R> => { const mine = ask(...args); asked.push(mine.catch(() => undefined)); return mine; };
const press = kept((item: DeckItem, optionId: string) => answerWaiting({ act: async (action) => { await answerDeck(action as never, { deckItems: () => held.items(), complianceDoor: door } as unknown as DeckAnswerPorts); return EMPTY_FEATURES; } }, item, optionId));

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    dir = await mkdtemp(join(tmpdir(), 'genie-519-')); folder = join(dir, 'shop'); await mkdir(folder);
    git('init'); git('remote', 'add', 'origin', 'https://github.com/example/shop.git');
    isPrivate = false;
    held = new ComplianceHeld({ file: join(dir, 'choices.json'), workspaceName: () => 'Shop' });
    door = new ComplianceFiles({ held, isPrivate: async () => isPrivate });
    const host = new ComplianceHost({ folderOf: (id) => (id === 'shop' ? folder : null), files: door, today: () => '2026-12-23' });
    const whole = complianceBridge(host);
    bridge = { ...whole, scope: kept(whole.scope), record: kept(whole.record), answer: kept(whole.answer) };
    box = document.createElement('div'); document.body.append(box); root = null;
});
afterEach(async () => { await act(async () => { root?.unmount(); }); root = null; box.remove(); for (const one of asked.splice(0)) await one; await rm(dir, { recursive: true, force: true }); });

const draw = async (node: ReactElement) => { root ??= createRoot(box); await act(async () => { root!.render(node); }); };
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 500; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 700)}`);
};
const at = (selector: string) => box.querySelector<HTMLButtonElement>(selector);
const click = async (selector: string) => {
    const el = at(selector);
    if (!el) throw new Error(`nothing to click at ${selector}. The page says: ${box.textContent?.slice(0, 700)}`);
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
};
const warning = () => at('[data-compliance-waiting]');
const option = (id: string) => `[data-compliance-waiting] [data-waiting-option="${id}"]`;
const options = () => [...box.querySelectorAll('[data-compliance-waiting] button')].map((b) => b.textContent);
const asking = () => at('[data-compliance-next]')?.getAttribute('data-compliance-next') ?? null;
type Body = Parameters<typeof ComplianceBody>[0];
/** The page as the window keeps it: drawn again whenever the host's Deck changes. */
const page = async (over: Partial<Body> = {}) => {
    const show = () => <ComplianceBody bridge={bridge} workspaceId="shop" waiting={waitingHere(held.items(), 'shop')} onAnswerWaiting={press} {...over} />;
    // Never an `act` that nobody awaits: it stays open for ever, and nothing is drawn any more in the tests after it.
    held.onChange(() => { act(() => { root?.render(show()); }); });
    await draw(show());
    await until('the page is read', () => at('[data-compliance-ready]') !== null);
};
const answerOne = async (word: 'yes' | 'no' = 'yes') => { await click(`[data-compliance-next] [data-answer="${word}"]`); };
const warned = async () => { await answerOne(); await until('the warning', () => warning() !== null && at('[data-compliance-next]')!.getAttribute('aria-busy') === 'false'); };

describe('when it shows', () => {
    it('for a public repo without the line: what waits, the answer that was given, and three buttons; nothing is written', async () => {
        await page();
        const first = asking(), ask = at('[data-compliance-next] h2')!.textContent!;
        expect(warning()).toBeNull();
        await warned();
        expect(warning()!.textContent).toContain(PUBLIC);
        expect(warning()!.textContent).toContain(`${ask} Yes.`);
        expect(options()).toEqual(['Add to .gitignore', 'Write anyway', 'Don’t save']);
        // Said once, and nothing on the page took the answer as given.
        expect(at('[data-compliance-unsaved]')).toBeNull();
        expect(asking()).toBe(first);
        expect([existsSync(inShop('.ai')), existsSync(inShop('.gitignore'))]).toEqual([false, false]);
        expect(claimsIn(warning()!.textContent!)).toEqual([]);
        // Nobody is told to do Genie's work.
        expect(warning()!.textContent).not.toMatch(/by hand|yourself|open the file|try again/i);
    });

    it('not for a private repo, and not once the line is there: the answer is saved', async () => {
        isPrivate = true;
        await page();
        const first = asking();
        await answerOne();
        await until('the next question', () => asking() !== first);
        expect([warning(), saved()]).toEqual([null, 1]);
        isPrivate = false;
        await writeFile(inShop('.gitignore'), '.ai/compliance/\n');
        const second = asking();
        await answerOne();
        await until('the one after', () => asking() !== second);
        expect([warning(), saved()]).toEqual([null, 2]);
    });

    it('for this workspace only, and only for compliance files', () => {
        const item = (id: string, workspaceId: string | null) => ({ id, workspaceId }) as DeckItem;
        const mine = item('genie:compliance:shop:2', 'shop');
        expect(waitingHere([item('q_1', 'shop'), item('genie:compliance:other:1', 'other'), mine], 'shop')).toBe(mine);
        expect(waitingHere([item('q_1', 'shop'), item('genie:compliance:other:1', 'other')], 'shop')).toBeNull();
        expect(waitingHere(null, 'shop')).toBeNull();
        expect(waitingHere([mine], null)).toBeNull();
    });
});

describe('what the person chooses, Genie does', () => {
    it('"Add to .gitignore" shows its progress, then that it is saved, and what applies is up to date', async () => {
        let go!: () => void;
        const gate = new Promise<void>((r) => { go = r; });
        let pressed = 0;
        await page({ onAnswerWaiting: async (item, id) => { pressed += 1; await gate; return press(item, id); } });
        const first = asking();
        await warned();
        await click(option('ignore'));
        expect(at(option('ignore'))!.getAttribute('aria-busy')).toBe('true');
        expect(at(option('write'))!.getAttribute('aria-busy')).not.toBe('true');
        expect([...box.querySelectorAll<HTMLButtonElement>('[data-compliance-waiting] button')].every((b) => b.disabled)).toBe(true);
        await click(option('write'));
        expect(pressed).toBe(1);
        go();
        await until('it is saved', () => at('[data-compliance-settled="ignore"]') !== null);
        await until('the next question', () => asking() !== first);
        expect(warning()).toBeNull();
        expect(at('[data-compliance-settled]')!.textContent).toMatch(/^Saved\./);
        expect(await readFile(inShop('.gitignore'), 'utf8')).toBe('/.ai/compliance/\n');
        expect(saved()).toBe(1);
        // It says so until the next thing is done, and does not ask again.
        const second = asking();
        await answerOne();
        await until('the one after', () => asking() !== second);
        expect([warning(), at('[data-compliance-settled]'), saved()]).toEqual([null, null, 2]);
    });

    it('one that did not work says why, once, and offers Retry; retried, it goes', async () => {
        await mkdir(inShop('.gitignore'));
        await page();
        await warned();
        await click(option('ignore'));
        await until('why not', () => at('[data-waiting-failed]') !== null);
        expect(at('[data-waiting-failed]')!.textContent).toContain('could not add the line');
        expect(warning()!.textContent!.match(/could not add the line/g)).toHaveLength(1);
        expect(options()).toEqual(['Retry', 'Write anyway', 'Don’t save']);
        expect(at('[data-compliance-settled]')).toBeNull();
        await rm(inShop('.gitignore'), { recursive: true });
        await click(option('ignore'));
        await until('it is saved', () => at('[data-compliance-settled="ignore"]') !== null);
        expect([warning(), saved()]).toEqual([null, 1]);
    });

    it.each([['no report', false], ['a report', true]])('files git already has, %s: "Take out of git" is offered, names the folder, and what is left is said', async (_with, report) => {
        await mkdir(inShop('.ai/compliance/reports'), { recursive: true });
        await writeFile(inShop(PROFILE), '{"version":1,"answers":{}}');
        if (report) await writeFile(inShop('.ai/compliance/reports/old.md'), 'old');
        git('add', '.');
        await page();
        await warned();
        expect(options()).toEqual(['Take out of git', 'Write anyway', 'Don’t save']);
        expect(warning()!.textContent).toContain('the whole .ai/compliance/ folder out of git');
        expect(warning()!.textContent!.includes('with the reports already in git')).toBe(report);
        expect(warning()!.textContent).toContain('deletes them from other people\'s copies');
        await click(option('untrack'));
        await until('it is saved', () => at('[data-compliance-settled="untrack"]') !== null);
        for (const said of ['all of .ai/compliance/', 'stay on this machine', 'next commit is yours to make', 'deletes them from other people\'s copies', 'earlier commits still have them']) expect(at('[data-compliance-settled]')!.textContent).toContain(said);
        expect([git('ls-files'), saved()]).toEqual(['', 1]);
    });

    it('more goes than was said: the button keeps its own words, and says Retry only once the same thing did not work (Tynn #1225)', async () => {
        await mkdir(inShop('.ai/compliance/reports'), { recursive: true });
        await writeFile(inShop(PROFILE), '{"version":1,"answers":{}}');
        git('add', '.');
        await writeFile(inShop('.ai/compliance/reports/old.md'), 'old');
        await page();
        await warned();
        expect(warning()!.textContent).not.toContain('with the reports already in git');
        git('add', '.ai/compliance/reports/old.md');
        const why = () => at('[data-waiting-failed]')?.textContent ?? '', button = () => at(option('untrack'))!;
        const icon = button().querySelector('svg')?.outerHTML;
        await click(option('untrack'));
        await until('it comes back', () => why().includes('they would go too') && warning()!.textContent!.includes('with the reports already in git'));
        expect([options(), button().getAttribute('aria-label'), button().querySelector('svg')?.outerHTML === icon]).toEqual([['Take out of git', 'Write anyway', 'Don’t save'], null, true]);
        expect([git('ls-files').includes('old.md'), saved()]).toEqual([true, 0]);
        // Agreed to now, and git is at work elsewhere: that did not work, and nothing else would go.
        await writeFile(inShop('.git/index.lock'), '');
        await click(option('untrack'));
        await until('it did not work', () => why().includes('Git did not take these files out'));
        expect([options(), button().getAttribute('aria-label')]).toEqual([['Retry', 'Write anyway', 'Don’t save'], 'Retry: Take out of git']);
        await rm(inShop('.git/index.lock'));
        await click(option('untrack'));
        await until('it is saved', () => at('[data-compliance-settled="untrack"]') !== null);
        expect([git('ls-files'), saved()]).toEqual(['', 1]);
    });

    it('taken out where `.ai` is a repository of its own, the page names the folder the warning named', async () => {
        await mkdir(inShop('.ai/compliance'), { recursive: true });
        await writeFile(inShop(PROFILE), '{"version":1,"answers":{}}');
        const inner = (...args: string[]) => execFileSync('git', args, { cwd: inShop('.ai'), stdio: 'pipe' }).toString();
        inner('init');
        inner('add', '.');
        await page();
        await warned();
        expect(warning()!.textContent).toContain('the whole compliance/ folder out of git');
        await click(option('untrack'));
        await until('it is saved', () => at('[data-compliance-settled="untrack"]') !== null);
        expect(at('[data-compliance-settled]')!.textContent).toMatch(/^Saved[.] Git leaves out all of compliance[/][.] /);
        expect([inner('ls-files'), saved()]).toEqual(['', 1]);
    });

    it('"Write anyway" saves it; "Don’t save" does not, says so, and the question is still asked', async () => {
        await page();
        const first = asking();
        await warned();
        await click(option('drop'));
        await until('it is dropped', () => at('[data-compliance-settled="drop"]') !== null);
        expect(at('[data-compliance-settled]')!.textContent).toBe('Nothing was saved.');
        expect([warning(), asking(), saved()]).toEqual([null, first, 0]);
        await warned();
        await click(option('write'));
        await until('it is saved', () => at('[data-compliance-settled="write"]') !== null);
        await until('the next question', () => asking() !== first);
        expect(saved()).toBe(1);
    });

    it('answered on the Dashboard instead: the page shows what was saved', async () => {
        await page();
        const first = asking();
        await warned();
        const [item] = held.items();
        await act(async () => { expect(await press(item!, 'write')).toEqual({ state: 'done' }); });
        await until('the next question', () => asking() !== first);
        expect([warning(), at('[data-compliance-unsaved]')]).toEqual([null, null]);
        // Too late is no failure, and it is not done either: nothing was carried out for it.
        expect(await press(item!, 'write')).toEqual({ state: 'gone' });
    });

    /** The page of a machine that has not heard yet: it shows the item as it was until `hears`. */
    const behind = async (onAnswerWaiting: Body['onAnswerWaiting'] = press) => {
        let item: DeckItem | null = null;
        const show = () => <ComplianceBody bridge={bridge} workspaceId="shop" waiting={item} onAnswerWaiting={onAnswerWaiting} />;
        await draw(show());
        await until('the page is read', () => at('[data-compliance-ready]') !== null);
        await answerOne();
        await until('it waits', () => held.items().length === 1 && at('[data-compliance-next]')!.getAttribute('aria-busy') === 'false');
        item = waitingHere(held.items(), 'shop');
        await draw(show());
        expect(options()).toHaveLength(3);
        return { item: item!, hears: async () => { item = waitingHere(held.items(), 'shop'); await draw(show()); } };
    };

    it.each([['drop', 'ignore', 0], ['write', 'drop', 1], ['ignore', 'write', 1]] as const)('answered with "%s" on another machine, then "%s" pressed on a page that has not heard: it says that it was answered already, never that this was done', async (there, here, kept) => {
        const real = bridge.scope;
        let reads = 0;
        bridge = { ...bridge, scope: (id) => { reads += 1; return real(id); } };
        const page = await behind();
        const question = asking();
        expect(await press(page.item, there)).toEqual({ state: 'done' });
        const before = reads;
        await click(option(here));
        await until('the item is gone', () => warning() === null);
        // Not what was pressed, for that did not happen; nor what was chosen there, for the page does not know.
        expect(at('[data-compliance-settled]')?.textContent ?? null).toBeNull();
        expect(at('[data-compliance-elsewhere]')!.textContent).toMatch(/already answered somewhere else/);
        expect(at('[data-compliance-elsewhere]')!.textContent).not.toMatch(/saved|\.gitignore/i);
        expect([...box.querySelectorAll('[role="alert"]')].map((e) => e.textContent)).toEqual([]);
        expect([at('[data-waiting-failed]'), at('[data-compliance-unsaved]')]).toEqual([null, null]);
        // What holds now is read again.
        await until('what holds now', () => reads > before && (asking() !== question) === (kept === 1));
        expect(saved()).toBe(kept);
        await page.hears();
        expect(at('[data-compliance-elsewhere]')).not.toBeNull();
        // Until the next thing is done.
        await answerOne();
        await until('it is put away', () => at('[data-compliance-elsewhere]') === null);
    });

    it('answered on another machine, and something else waits by now: that is shown, and can be answered', async () => {
        const page = await behind();
        await press(page.item, 'drop');
        await bridge.answer('shop', { 'Q-CARD-DATA': 'no' });
        const next = held.items()[0]!;
        expect(next.id).not.toBe(page.item.id);
        await click(option('ignore'));
        await until('the old one is gone', () => warning() === null);
        await page.hears();
        expect(warning()!.getAttribute('data-compliance-waiting')).toBe(next.id);
        expect([at('[data-compliance-settled]'), at('[data-compliance-elsewhere]'), at('[data-waiting-failed]')]).toEqual([null, null, null]);
        expect(saved()).toBe(0);
        // That one is answered elsewhere too, with nothing pressed here: what was said of the old one does not come back.
        expect(await press(next, 'write')).toEqual({ state: 'done' });
        await page.hears();
        await until('what holds now', () => at('[data-compliance-next]')!.getAttribute('aria-busy') === 'false' && warning() === null);
        expect([at('[data-compliance-settled]'), at('[data-compliance-elsewhere]')]).toEqual([null, null]);
        expect(saved()).toBe(1);
    });

    it('done, but the word of it was lost, and pressed again: it was answered already, and nobody is said to have done it elsewhere', async () => {
        let lost = true;
        const page = await behind(async (item, id) => {
            const got = await press(item, id);
            if (!lost) return got;
            lost = false;
            return { state: 'failed', why: 'The connection was lost.' };
        });
        await click(option('write'));
        await until('why', () => at('[data-waiting-failed]') !== null);
        await click(option('write'));
        await until('the item is gone', () => warning() === null);
        expect(at('[data-compliance-settled]')?.textContent ?? null).toBeNull();
        expect(at('[data-compliance-elsewhere]')!.textContent).toMatch(/already answered/);
        expect(at('[data-compliance-elsewhere]')!.textContent).not.toMatch(/somewhere else|nothing/);
        await page.hears();
        expect(saved()).toBe(1);
    });

    it('that cannot be saved any more is said, though nothing waits now', async () => {
        await page();
        await warned();
        await mkdir(inShop('.ai/compliance'), { recursive: true });
        await writeFile(inShop(PROFILE), '{ half');
        await click(option('write'));
        await until('why not', () => at('[data-waiting-failed]') !== null);
        expect(at('[data-waiting-failed]')!.textContent).toContain('not whole JSON');
        expect(at('[data-compliance-settled]')).toBeNull();
        await click('[data-action="put-away-waiting"]');
        expect(at('[data-waiting-failed]')).toBeNull();
    });
});

/** The window with what waits at the host now, on the page of `route`. */
const theWindow = () => {
    const snapshot: GenieSnapshot = { ...EMPTY_SNAPSHOT, agents: [], deckItems: held.items(), workstation: { name: 'alphar', healthy: true }, workspaces: [{ id: 'shop', name: 'Shop', path: '/w/shop', agentsKnown: true }, { id: 'other', name: 'Other', path: '/w/other', agentsKnown: true }] };
    return (route: string) => (
        <Shell route={route} snapshot={snapshot} servable={SERVABLE} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null} features={EMPTY_FEATURES} compliance={bridge} onAnswerCompliance={press}
            onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null}
            onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} onFeature={() => {}} />
    );
};
const toast = () => at('[data-notice-toast^="genie:compliance:"]');

describe('who may choose', () => {
    it('a guest, and who only reads, see what waits and get no button', async () => {
        await page();
        await warned();
        for (const over of [{ onAnswerWaiting: undefined }, { readOnly: 'This link only reads.' }] as Partial<Body>[]) {
            await draw(<ComplianceBody bridge={bridge} workspaceId="shop" waiting={waitingHere(held.items(), 'shop')} onAnswerWaiting={press} {...over} />);
            expect(warning()!.textContent).toContain(PUBLIC);
            expect(warning()!.textContent).toContain('owner of this Genie');
            expect(options()).toEqual([]);
        }
        await draw(<ComplianceBody bridge={bridge} workspaceId="shop" waiting={waitingHere(held.items(), 'shop')} onAnswerWaiting={press} />);
        expect(options(), 'CONTROL').toHaveLength(3);
    });

    it('the window gives it the host\'s item, and shows that item in one place: on the page, or in a toast elsewhere', async () => {
        await bridge.answer('shop', { 'Q-CARD-DATA': 'no' });
        const shell = theWindow();
        await draw(shell('genie://compliance?workspace=shop'));
        await until('the warning', () => warning() !== null);
        expect(options()).toHaveLength(3);
        expect(toast()).toBeNull();
        await draw(shell('genie://compliance?workspace=other'));
        await until('the toast on another workspace\'s page', () => toast() !== null);
        expect(warning()).toBeNull();
        await draw(shell('genie://dashboard'));
        expect(toast()).not.toBeNull();
    });

    it('on every tab of the page: what waits stays there, with its buttons, and no toast says it a second time', async () => {
        await bridge.answer('shop', { 'Q-CARD-DATA': 'no' });
        await draw(theWindow()('genie://compliance?workspace=shop'));
        await until('the warning', () => warning() !== null);
        for (const name of ['runs', 'findings', 'guides', 'workspace']) {
            await click(`[data-compliance-tab="${name}"]`);
            expect(at(`[data-compliance-tab="${name}"]`)!.getAttribute('aria-selected'), name).toBe('true');
            expect([box.querySelectorAll('[data-compliance-waiting]').length, options().length, toast()], name).toEqual([1, 3, null]);
        }
    });

    it('the window and the phone give the answer to whoever has full control of the host only', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toMatch(/onAnswerCompliance=\{remote\.state\?\.connected === true && !hasFullControl\(remote\.state\) \? undefined : /);
        expect(app).toMatch(/<ComplianceBody [^]*?waiting=\{waitingHere\(snapshot\.deckItems, view\.workspaceId\)\}[^]*?onAnswerWaiting=\{remote\.state && hasFullControl\(remote\.state\) \? /);
    });
});
