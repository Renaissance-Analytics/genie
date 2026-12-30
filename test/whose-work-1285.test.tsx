// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldLine, HostButton, hostSays, NO_ANSWER_MS, useAtWork, useHeldUp, useHostSays, useMenuWork, type HostAsk } from '../src/renderer/components/HostButton.js';
import { HostChoice } from '../src/renderer/components/HostChoice.js';
import { ShownComputerContext } from '../src/renderer/shown-computer.js';

/**
 * WHOSE WORK IT IS (Tynn #1285, #1438): one window shows this computer and then another. What a computer is at, and what was asked of
 * it, is shown while the window shows that one, and is there again when it is back.
 */
let root: Root; let box: HTMLElement; let n = 0; let ACCOUNT = '';
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); ACCOUNT = `m${n += 1}`; });
afterEach(async () => { await act(async () => { hostSays({ atWork: [] }, 'desk'); hostSays({ atWork: [] }, 'studio'); root.unmount(); }); box.remove(); });
const show = (on: string, node: ReactNode) => act(async () => { root.render(<ShownComputerContext.Provider value={on}>{node}</ShownComputerContext.Provider>); });
const deskIsAtIt = () => act(async () => { hostSays({ atWork: [{ action: 'accounts.remove', of: ACCOUNT }] }, 'desk'); });
const ask = (): HostAsk => ({ action: 'accounts.remove', of: ACCOUNT });

describe('what one computer is at', () => {
    it('is not what the other one’s button shows', async () => {
        const button = <HostButton action="accounts.remove" of={ACCOUNT} run={() => undefined}>Remove</HostButton>;
        const busy = () => box.querySelector<HTMLButtonElement>('[data-host-action]')!.disabled;
        await deskIsAtIt();
        await show('desk', button);
        expect(busy()).toBe(true);
        await show('studio', button);
        expect(busy()).toBe(false);
        await show('desk', button);
        expect(busy()).toBe(true);
    });
    it('is not what keeps another control of the other one waiting', async () => {
        const Probe = () => <i>{String(useAtWork()(ask()))}</i>;
        await deskIsAtIt();
        await show('desk', <Probe />);
        expect(box.textContent).toBe('true');
        await show('studio', <Probe />);
        expect(box.textContent).toBe('false');
    });
    it('is not what the other one’s menu shows', async () => {
        const Probe = () => <i>{String(useMenuWork([ask()]).busy)}</i>;
        await deskIsAtIt();
        await show('desk', <Probe />);
        expect(box.textContent).toBe('true');
        await show('studio', <Probe />);
        expect(box.textContent).toBe('false');
    });
});

describe('what waits on one computer', () => {
    it('is not said on the other one: its Cancel or Stop would go to the computer that is shown', async () => {
        const Probe = () => <i>{String(useHeldUp()({ action: 'accounts.remove', of: ACCOUNT })?.waits ?? null)}</i>;
        const button = <><HeldLine asks={[{ action: 'accounts.remove', of: ACCOUNT }]} /><HostButton action="accounts.remove" of={ACCOUNT} run={() => undefined}>Remove</HostButton></>;
        await act(async () => { hostSays({ atWork: [{ action: 'accounts.remove', of: ACCOUNT, waits: 'the PHP install', back: true }] }, 'desk'); });
        await show('desk', <><Probe />{button}</>);
        expect([box.querySelector('i')!.textContent, document.querySelector('[data-work-held]') !== null]).toEqual(['the PHP install', true]);
        await show('studio', <><Probe />{button}</>);
        expect([box.querySelector('i')!.textContent, document.querySelector('[data-work-held]') !== null]).toEqual(['null', false]);
    });
});

describe('what was asked of one computer', () => {
    it('is not over because the other one is at nothing: why it was refused is still said, however late', async () => {
        vi.useFakeTimers();
        try {
            let end: (r: { ok: false; reason: string }) => void = () => {};
            const button = <HostButton action="accounts.remove" of={ACCOUNT} run={() => new Promise((ok) => { end = ok; })}>Remove</HostButton>;
            await show('desk', button);
            await act(async () => { box.querySelector<HTMLButtonElement>('[data-host-action]')!.click(); });
            await deskIsAtIt();
            await act(async () => { hostSays({ atWork: [] }, 'studio'); });
            await act(async () => { await vi.advanceTimersByTimeAsync(NO_ANSWER_MS + 100); });
            await act(async () => { end({ ok: false, reason: 'It is in use.' }); });
            expect(document.querySelector('[data-action-refused]')?.textContent).toContain('It is in use.');
        } finally { vi.useRealTimers(); }
    });
    it('and an older computer, which lists nothing, has an empty list of its own at each answer', async () => {
        const Says = ({ on, list }: { on: string; list: readonly [] }) => { useHostSays({ rows: undefined, flows: undefined, offers: undefined, accounts: undefined, mcp: undefined, update: undefined, featuresAtWork: list }, undefined, on); return <i>{String(useAtWork()(ask()))}</i>; };
        await act(async () => { hostSays({ featuresAtWork: [{ action: 'accounts.remove', of: ACCOUNT }] }, 'studio'); });
        const one: readonly [] = [];
        await show('desk', <Says on="desk" list={one} />);
        await show('studio', <Says on="studio" list={one} />);
        // The same object: still the first one's, so it says nothing of this one.
        expect(box.textContent).toBe('true');
        await show('studio', <Says on="studio" list={[]} />);
        expect(box.textContent).toBe('false');
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toContain('useMemo(() => features.atWork ?? [], [features])');
        expect(app).toContain('useMemo(() => (accountsSnapshot ? accountsSnapshot.atWork ?? [] : undefined), [accountsSnapshot])');
    });
    it('from a menu, is at work and refused at that one’s menu alone', async () => {
        let menu!: ReturnType<typeof useMenuWork>, end: (r: { ok: false; reason: string }) => void = () => {};
        const Probe = () => { menu = useMenuWork([ask()]); return null; };
        await show('desk', <Probe />);
        await act(async () => { menu.start(ask(), () => new Promise((ok) => { end = ok; })); });
        expect(menu.busy).toBe(true);
        await show('studio', <Probe />);
        expect(menu.busy).toBe(false);
        await act(async () => { end({ ok: false, reason: 'It is in use.' }); });
        expect(menu.refused).toBeNull();
        await show('desk', <Probe />);
        expect([menu.busy, menu.refused]).toEqual([false, 'It is in use.']);
    });
    it('a choice that computer said yes to after the switch does not go on waiting for the other one to show it', async () => {
        let yes: () => void = () => {}, change: (v: boolean) => void = () => {};
        const choice = (value: boolean) => <HostChoice action="agent.setting" of={ACCOUNT} value={value} run={() => new Promise((ok) => { yes = () => ok({ ok: true }); })}>{(at) => { change = at.change; return <i>{String(at.busy)}</i>; }}</HostChoice>;
        const busy = () => box.querySelector('i')!.textContent;
        await show('desk', choice(false));
        await act(async () => { change(true); });
        expect(busy()).toBe('true');
        await show('studio', choice(false));
        expect(busy()).toBe('false');
        await act(async () => { yes(); });
        await show('desk', choice(false));
        expect(busy()).toBe('false');
    });
    it('a choice that was closed before the computer said yes is not saving for good when it is opened again', async () => {
        let yes: () => void = () => {}, change: (v: boolean) => void = () => {};
        const choice = <HostChoice action="agent.setting" of={ACCOUNT} value={false} run={() => new Promise((ok) => { yes = () => ok({ ok: true }); })}>{(at) => { change = at.change; return <i>{String(at.busy)}</i>; }}</HostChoice>;
        await show('desk', choice);
        await act(async () => { change(true); });
        await show('desk', null);
        await act(async () => { yes(); });
        await show('desk', choice);
        expect(box.querySelector('i')!.textContent).toBe('false');
    });
    it('a choice that waits to be shown stops waiting when the window goes to another computer', async () => {
        let change: (v: boolean) => void = () => {};
        const choice = <HostChoice action="agent.setting" of={ACCOUNT} value={false} run={() => Promise.resolve({ ok: true })}>{(at) => { change = at.change; return <i>{String(at.busy)}</i>; }}</HostChoice>;
        await show('desk', choice);
        await act(async () => { change(true); });
        expect(box.querySelector('i')!.textContent).toBe('true');
        await show('studio', choice);
        await show('desk', choice);
        expect(box.querySelector('i')!.textContent).toBe('false');
    });
});
