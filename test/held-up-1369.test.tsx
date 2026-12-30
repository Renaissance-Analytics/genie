// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkBook, type AtWork } from '../src/core/at-work.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { ActButton } from '../src/renderer/components/ActButton.js';
import { HeldLine, hostSays, HostButton, useLetGo, type LetGo } from '../src/renderer/components/HostButton.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { cardsAtWork, toolsAtWork } from '../src/renderer/toolchain-view.js';
import { useRunningHeard } from '../src/renderer/use-running-heard.js';
import { Working } from '../src/renderer/working.js';

/** WHAT IS HELD UP SAYS SO (Tynn #1369): at its own button, for what it waits, with its way back; and each tool's card is its own. */
let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); hostSays({ featuresAtWork: [] }); }); box.remove(); vi.useRealTimers(); });
const INSTALL: FeatureAction = { kind: 'toolchain.installPhp', version: '8.5.1', consent: true };
const Page = ({ ask, letGo, twice = false }: { ask: FeatureAction; letGo: LetGo; twice?: boolean }) => { useLetGo(letGo); return <>{(twice ? [1, 2] : [1]).map((i) => <ActButton key={i} ask={ask} onAction={() => new Promise(() => {})}>Install</ActButton>)}</>; };
const says = (more: Partial<AtWork> | null) => act(async () => { hostSays({ featuresAtWork: more === null ? [] : [{ ...pressOfFeature(INSTALL), ...more }] }); });
/** Pressed in this window: only there does a button without a line of its row speak for itself (Tynn #1285). */
const press = () => act(async () => { box.querySelector('button')!.click(); });
const heldUp = () => [...document.querySelectorAll<HTMLElement>('[data-work-held]')];
const way = () => document.querySelector<HTMLButtonElement>('[data-work-let-go]');

describe('at its own button', () => {
    it('it says what it waits for, and Cancel takes it back', async () => {
        const letGo = vi.fn(async () => undefined); await act(async () => { root.render(<Page ask={INSTALL} letGo={letGo} />); }); await press();
        await says({ waits: 'the PHP install', back: true });
        expect([heldUp().map((e) => e.textContent), way()?.textContent]).toEqual([['Waits for the PHP installCancel'], 'Cancel']);
        await act(async () => { way()!.click(); });
        expect(letGo).toHaveBeenCalledWith('work.takeBack', expect.objectContaining(pressOfFeature(INSTALL)));
        await says(null); expect(heldUp()).toEqual([]);
    });
    it('during an update it says that it is not started, with Cancel (Tynn #1535)', async () => {
        await act(async () => { root.render(<Page ask={INSTALL} letGo={async () => undefined} />); });
        await says({ waits: 'Genie to update', back: true });
        expect([heldUp().map((e) => e.textContent), way()?.textContent]).toEqual([['Not started while Genie updatesCancel'], 'Cancel']);
    });
    it('under way it says nothing more than before; not over in time it says so, with Stop where it can be ended', async () => {
        const letGo = vi.fn(async () => undefined); await act(async () => { root.render(<Page ask={INSTALL} letGo={letGo} />); }); await press();
        await says({ stops: true }); expect(heldUp()).toEqual([]);
        await says({ late: true }); expect([heldUp()[0]?.textContent, way()]).toEqual(['It has not answered yet', null]);
        await says({ late: true, stops: true }); expect(way()?.textContent).toBe('Stop');
        await act(async () => { way()!.click(); }); expect(letGo).toHaveBeenCalledWith('work.end', expect.objectContaining(pressOfFeature(INSTALL)));
    });
    it('what has begun and waits inside offers no way back', async () => {
        await act(async () => { root.render(<Page ask={INSTALL} letGo={async () => undefined} />); }); await press();
        await says({ waits: 'the install of Git' }); expect([heldUp()[0]?.textContent, way()]).toEqual(['Waits for the install of Git', null]);
    });
    it('two buttons of the same work: one of them says it', async () => {
        await act(async () => { root.render(<Page ask={INSTALL} letGo={async () => undefined} twice />); }); await press();
        await says({ waits: 'the PHP install', back: true });
        expect(heldUp()).toHaveLength(1);
    });
    it('a window opened while it already waits says so at once, in the line of its row', async () => {
        await says({ waits: 'the PHP install', back: true });
        await act(async () => { root.render(<><HeldLine asks={[pressOfFeature(INSTALL)]} /><Page ask={INSTALL} letGo={async () => undefined} /></>); });
        expect([heldUp().map((e) => e.textContent), way()?.textContent]).toEqual([['Waits for the PHP installCancel'], 'Cancel']);
    });
    it('one more button of the same work, or one drawn again, tells nobody: the same one says the same', () => {
        const rows = new Working(), told = vi.fn(), held = () => true;
        const gone = rows.draw('k', 'first', held); rows.subscribe(told);
        const second = rows.draw('k', 'second', held); second(); rows.draw('k', 'second', held)();
        expect(told).not.toHaveBeenCalled();
        gone(); expect(told).toHaveBeenCalledTimes(1);
        rows.draw('quiet', 'first', () => false)(); expect(told).toHaveBeenCalledTimes(1);
    });
    it('the button that said it goes: the one that is left says it', async () => {
        const Two = ({ first }: { first: boolean }) => <>{first ? <ActButton key="1" ask={INSTALL} onAction={() => new Promise(() => {})}>One</ActButton> : null}<ActButton key="2" ask={INSTALL} onAction={() => new Promise(() => {})}>Two</ActButton></>;
        await act(async () => { root.render(<Two first />); }); await press();
        await says({ waits: 'the PHP install', back: true }); expect(heldUp()).toHaveLength(1);
        await act(async () => { root.render(<Two first={false} />); });
        expect(heldUp()).toHaveLength(1);
    });
    it('CONTROL: another work\'s button says nothing', async () => {
        await act(async () => { root.render(<HostButton action="agent.stop" of="x" run={() => undefined}>Stop</HostButton>); });
        await says({ waits: 'the PHP install', back: true }); expect(heldUp()).toEqual([]);
    });
});

describe('the Toolchain page', () => {
    const tools = [{ tool: 'git', installed: '2.50', latest: '2.51', tone: 'update-available' as const, source: 'winget' }, { tool: 'composer', installed: '2.7', latest: '2.8', tone: 'update-available' as const, source: 'winget' }];
    const render = (more: Partial<NonNullable<FeatureData['toolchain']>>) => { box.innerHTML = renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools, checkedAt: 1, ...more } }} onAction={() => {}} onNavigate={() => {}} />); };
    const card = (key: string) => box.querySelector<HTMLElement>(`[data-tool-card="${key}"]`)!;
    const off = (key: string) => { const all = [...card(key).querySelectorAll<HTMLButtonElement>('[data-card-primary] button, button[data-card-primary]')]; return all.length > 0 && all.every((b) => b.disabled); };
    it('one tool at work: its card shows the step, and the other cards and the page can be used', () => {
        render({ busy: 'Installing git', updating: { tool: 'git', step: 'Installing' }, running: [{ tool: 'git', step: 'Installing', work: { action: 'feature.once', of: 'x' } }] });
        expect(card('git').querySelector('[data-card-progress]')?.textContent).toContain('Installing');
        expect([off('composer'), card('composer').querySelector('[data-card-progress]'), box.querySelector<HTMLButtonElement>('[aria-label="Check and repair"]')?.disabled]).toEqual([false, null, false]);
    });
    it('CONTROL: an older host names none, and the page waits for its one thing as before', () => {
        render({ busy: 'Installing git', updating: { tool: 'git', step: 'Installing' } });
        expect([off('composer'), box.querySelector<HTMLButtonElement>('[aria-label="Check and repair"]')?.disabled]).toEqual([true, true]);
    });
    it('what can be ended has its Stop on its card from the start', async () => {
        const letGo = vi.fn(async () => undefined), git: AtWork = { action: 'feature.once', of: 'git' };
        const draw = () => act(async () => { root.render(<><Page ask={INSTALL} letGo={letGo} /><ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools, checkedAt: 1, running: [{ tool: 'git', step: 'Installing', work: { action: git.action, of: git.of } }] } }} onAction={() => {}} onNavigate={() => {}} /></>); });
        await act(async () => { hostSays({ featuresAtWork: [git] }); }); await draw();
        expect(card('git').querySelector('[data-work-let-go]')).toBeNull();
        await act(async () => { hostSays({ featuresAtWork: [{ ...git, stops: true }] }); });
        const end = card('git').querySelector<HTMLButtonElement>('[data-work-let-go="work.end"]');
        expect([end?.textContent, card('git').querySelector('[data-card-progress]')?.textContent?.includes('Installing'), card('git').querySelector('[data-card-held]')]).toEqual(['Stop', true, null]);
        await act(async () => { end!.click(); }); expect(letGo).toHaveBeenCalledWith('work.end', expect.objectContaining(git));
    });
    it('every program at work is known to a start that waits for one, not the latest alone', () => {
        expect(toolsAtWork({ tools, checkedAt: 1, updating: { tool: 'php', step: 'x' }, running: [{ tool: 'claude-code', step: 'x' }, { tool: 'php', step: 'x' }] })).toEqual(['claude-code', 'php']);
        // An older host names its one update.
        expect([toolsAtWork({ tools, checkedAt: 1, updating: { tool: 'codex', step: 'x' } }), toolsAtWork({ tools, checkedAt: 1 }), toolsAtWork(null)]).toEqual([['codex'], [], []]);
        const shell = readFileSync(join(__dirname, '..', 'src/renderer/Shell.tsx'), 'utf8');
        expect(shell.match(/programsAtWork=[{]toolsAtWork[(]features[.]toolchain[)][}]/g)).toHaveLength(2);
    });
    it('two on one card: it shows the one that began first', () => {
        const now = cardsAtWork([{ tool: 'node', version: '24', step: 'Downloading' }, { tool: 'node', version: '22', step: 'Removing' }], new Map(), 1);
        expect([now.size, now.get('node')?.step]).toEqual([1, 'Downloading']);
    });
    it('a card counts from when its own work was first seen', () => {
        const since = new Map<string, number>(); cardsAtWork([{ tool: 'git', step: 'a' }], since, 100); const now = cardsAtWork([{ tool: 'git', step: 'b' }, { tool: 'php', step: 'c' }], since, 300);
        expect([now.get('git')?.since, now.get('php')?.since]).toEqual([100, 300]);
        cardsAtWork([], since, 400); expect(cardsAtWork([{ tool: 'git', step: 'a' }], since, 500).get('git')?.since).toBe(500);
    });
});

describe('how long a tool has been at work', () => {
    const tools = [{ tool: 'git', installed: '2.50', latest: '2.51', tone: 'update-available' as const, source: 'winget' }];
    type Running = NonNullable<NonNullable<FeatureData['toolchain']>['running']>;
    /** A window: it hears of the host on every page; the Toolchain page is one of them. */
    const Window = ({ running, open }: { running: Running; open: boolean }) => { useRunningHeard(running); return open ? <ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools, checkedAt: 1, running } }} onAction={() => {}} onNavigate={() => {}} /> : null; };
    const shown = () => box.querySelector('[data-tool-card="git"] [data-card-elapsed]')?.textContent ?? null;
    const draw = (running: Running, open: boolean) => act(async () => { root.render(<Window running={running} open={open} />); });
    const later = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); });
    afterEach(() => { vi.useRealTimers(); });
    it('the page left and opened again goes on counting, though the host said nothing new meanwhile', async () => {
        const said: Running = [{ tool: 'git', step: 'Downloading', ran: 0 }];
        await draw(said, true); await later(5_000); expect(shown()).toBe('0:05');
        await draw(said, false); await later(40_000); await draw(said, true);
        expect(shown()).toBe('0:45');
        await later(2_000); expect(shown()).toBe('0:47');
    });
    it('said while another page was open: it is counted from when it was said', async () => {
        const said: Running = [{ tool: 'git', step: 'Downloading', ran: 2_000 }];
        await draw(said, false); await later(40_000); await draw(said, true); expect(shown()).toBe('0:42');
    });
    it('a window opened later shows the same time as the first', async () => {
        await draw([{ tool: 'git', step: 'Downloading', ran: 45_300 }], true);
        expect(shown()).toBe('0:45');
    });
    it('a new step does not begin the count again, and the next work on the same card does', async () => {
        await draw([{ tool: 'git', step: 'Downloading', ran: 30_000 }], true);
        await draw([{ tool: 'git', step: 'Unpacking', ran: 31_000 }], true); expect(shown()).toBe('0:31');
        await draw([{ tool: 'git', step: 'Removing', ran: 1_000 }], true); expect(shown()).toBe('0:01');
    });
    it('CONTROL: a host that does not say for how long: counted from when this page saw it, as before', async () => {
        const said: Running = [{ tool: 'git', step: 'Downloading' }];
        await draw(said, false); await later(40_000); await draw(said, true); expect(shown()).toBe('0:00');
        await later(3_000); expect(shown()).toBe('0:03');
    });
    it('the app\'s own window hears of it on every page', () => {
        expect(readFileSync(join(__dirname, '..', 'src/renderer/App.tsx'), 'utf8')).toContain('useRunningHeard(features.toolchain?.running);');
    });
});

describe('the list of what is at work', () => {
    const PHP: AtWork = { action: 'feature.once', of: 'php' };
    it('says a wait while every press of it waits, and tells when it changes', () => {
        const told = vi.fn(), book = new WorkBook(told), one = book.begin(PHP), two = book.begin(PHP);
        one.waits('the Node install', true); expect(book.list()).toEqual([PHP]);
        two.waits('the Node install', true); expect(book.list()).toEqual([{ ...PHP, waits: 'the Node install', back: true }]);
        const before = told.mock.calls.length; two.waits('the Node install', true); expect(told.mock.calls.length).toBe(before);
        one.end(); expect(book.list()).toHaveLength(1); two.waits(null); expect(book.list()).toEqual([PHP]);
        two.stops(true); expect(book.list()).toEqual([{ ...PHP, stops: true }]); two.end(); expect(book.list()).toEqual([]);
    });
    it('one that others wait for stays listed when its time is over, as not answered; the time it waited does not count', async () => {
        vi.useFakeTimers();
        const book = new WorkBook(() => {}), stays = book.begin(PHP, { most: 1_000, stays: true }); stays.waits('x', true);
        await vi.advanceTimersByTimeAsync(5_000); expect(book.list()).toEqual([{ ...PHP, waits: 'x', back: true }]);
        stays.waits(null); await vi.advanceTimersByTimeAsync(900); expect(book.list()).toEqual([PHP]);
        await vi.advanceTimersByTimeAsync(200); expect(book.list()).toEqual([{ ...PHP, late: true }]);
        stays.end(); expect(book.list()).toEqual([]);
        const goes = book.begin(PHP, { most: 1_000 }); await vi.advanceTimersByTimeAsync(1_100); expect(book.list()).toEqual([]); goes.end();
    });
});
