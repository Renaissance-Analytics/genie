// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartCause, StartFailure } from '../src/core/claude-start-failure.js';
import type { LiveSession } from '../src/core/roster.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { StartFailureCard, type StartFixAnswer } from '../src/renderer/components/StartFailureCard.js';

/**
 * THE CARD FOR THE NEW REASONS CLAUDE CODE DOES NOT START (Tynn #1226): it says what would be done to the person's file and
 * waits for a yes, and a guest's phone has no button the host would refuse. What finds and repairs: claude-start-causes-1226.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const q = (sel: string) => box.querySelector<HTMLElement>(sel);
const press = async (sel: string) => { await act(async () => { q(sel)!.click(); await new Promise((r) => { setTimeout(r, 0); }); }); };
const failure = (cause: StartCause): StartFailure => ({ cause, words: `Words of ${cause}.`, said: ['what it said'], ended: 'exit code 1' });
const buttons = () => [...box.querySelectorAll('[data-start-failure] button')].map((b) => b.textContent);

describe('the card asks before it touches the file', () => {
    const show = (go: () => Promise<StartFixAnswer>) => {
        const onFix = vi.fn(async (): Promise<StartFixAnswer> => ({ ok: false, ask: { words: 'This will be done.', yes: 'Do it', go } }));
        act(() => root.render(<StartFailureCard failure={failure('config-damaged')} onFix={onFix} />));
        return onFix;
    };

    it('Repair it shows what will be done, with a yes and Cancel; Cancel does nothing', async () => {
        const go = vi.fn(async (): Promise<StartFixAnswer> => ({ ok: true }));
        show(go);
        expect(buttons()).toEqual(['Repair it']);
        await press('[data-action="start-fix"]');
        expect(q('[data-start-ask]')?.textContent).toContain('This will be done.');
        expect(buttons()).toEqual(['Do it', 'Cancel']);
        await press('[data-action="start-fix-no"]');
        expect(q('[data-start-ask]')).toBeNull();
        expect(buttons()).toEqual(['Repair it']);
        expect(go).not.toHaveBeenCalled();
    });

    it('the yes does it, once; a refusal is said and the first button is back', async () => {
        const go = vi.fn(async (): Promise<StartFixAnswer> => ({ ok: false, reason: 'The disk is full.' }));
        show(go);
        await press('[data-action="start-fix"]');
        await press('[data-action="start-fix-yes"]');
        expect(go).toHaveBeenCalledOnce();
        expect(q('[data-start-refused]')?.textContent).toBe('The disk is full.');
        expect(buttons()).toEqual(['Repair it']);
    });
});

describe('a guest’s phone has no button that the host would refuse', () => {
    const show = (cause: StartCause, owner: boolean) => {
        const session = { running: false, turnState: 'failed', startedAt: 1, pendingApproval: null, plan: null, contextUsed: null, contextSize: null, failure: { reason: 'x', fixes: ['Restart'], start: failure(cause) } } as unknown as LiveSession;
        const detail: AgentDetail = { agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' } as AgentDetail['agent'], session, rows: [], turns: 0, cost: null, refusal: null };
        act(() => root.render(<MobileAgent detail={detail} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} onFixStart={async () => ({ ok: true })} hostName="studio" owner={owner} />));
    };

    for (const cause of ['config-damaged', 'too-old', 'mcp-server', 'signed-out'] as const) {
        it(`${cause}: who can do it, by the machine's name, and no button`, () => {
            show(cause, false);
            expect(buttons()).toEqual([]);
            expect(q('[data-start-instead]')?.textContent).toBe('Only the owner of studio can do this, in Genie there.');
            expect(q('[data-action="start-agent"]')).toBeNull();
        });
    }

    it('CONTROL: a guest may try again, and the owner has every button', () => {
        show('mcp-list', false);
        expect(buttons()).toEqual(['Try again']);
        show('config-damaged', true);
        expect(buttons()).toEqual(['Repair it']);
    });

    it('is wired: the phone’s page says whose it is', () => {
        const page = /<MobileAgent\s[^]*?\n {12}\/>/.exec(readFileSync('src/renderer/App.tsx', 'utf8'))?.[0] ?? '';
        expect(page).toContain('owner={remote.state?.isOwner === true}');
    });
});
