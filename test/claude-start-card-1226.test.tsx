// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatContext } from '../src/core/chat-view.js';
import type { StartCause, StartFailure } from '../src/core/claude-start-failure.js';
import type { LiveSession } from '../src/core/roster.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { StartFailureCard, type StartFixAnswer } from '../src/renderer/components/StartFailureCard.js';
import { insteadOfButton, type WindowMay } from '../src/renderer/start-fix.js';

/**
 * THE CARD FOR THE NEW REASONS CLAUDE CODE DOES NOT START (Tynn #1226): it says what would be done to the person's file and
 * waits for a yes, shows that it works and says the result, and a window has no button the host would refuse. What finds and repairs: claude-start-causes-1226.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const q = (sel: string) => box.querySelector<HTMLElement>(sel);
const press = async (sel: string) => { await act(async () => { q(sel)!.click(); await new Promise((r) => { setTimeout(r, 0); }); }); };
const failure = (cause: StartCause, more: Partial<StartFailure> = {}): StartFailure => ({ cause, words: `Words of ${cause}.`, said: ['what it said'], ended: 'exit code 1', ...more });
const DAMAGED = failure('unknown', { repair: 'claude-config' });
const WHO = 'Only the owner of studio, or someone with full control of the whole workstation, can do that.';
const buttons = () => [...box.querySelectorAll('[data-start-failure] button')].map((b) => b.textContent);

describe('the card asks before it touches the file', () => {
    const show = (go: () => Promise<StartFixAnswer>) => {
        const onFix = vi.fn(async (): Promise<StartFixAnswer> => ({ ok: false, ask: { words: 'This will be done.', yes: 'Do it', go } }));
        act(() => root.render(<StartFailureCard failure={DAMAGED} onFix={onFix} />));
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

describe('it shows that it works, and says the result', () => {
    const held = () => { let end = (_: StartFixAnswer) => {}; const answer = new Promise<StartFixAnswer>((r) => { end = r; }); return { answer, end: (a: StartFixAnswer) => act(async () => { end(a); await answer; }) }; };
    const button = (action: string) => q(`[data-action="${action}"]`) as HTMLButtonElement;

    it('from the press until each answer: Looking…, then Repairing… with Cancel off; then what was done, and the button again', async () => {
        vi.useFakeTimers();
        try {
            const look = held(), put = held();
            act(() => root.render(<StartFailureCard failure={DAMAGED} onFix={() => look.answer} />));
            act(() => button('start-fix').click());
            expect(button('start-fix').textContent).toBe('Looking…');
            expect(button('start-fix').disabled).toBe(true);
            await look.end({ ok: false, ask: { words: 'This will be done.', yes: 'Do it', go: () => put.answer } });
            act(() => button('start-fix-yes').click());
            expect(button('start-fix-yes').textContent).toBe('Repairing…');
            expect([button('start-fix-yes').disabled, button('start-fix-no').disabled]).toEqual([true, true]);
            await put.end({ ok: true, done: 'It was done.' });
            expect(q('[data-start-done]')?.textContent).toBe('It was done.');
            expect(buttons()).toEqual([]);
            act(() => { vi.advanceTimersByTime(8_000); });
            expect(q('[data-start-done]')).toBeNull();
            expect(buttons()).toEqual(['Repair it']);
        } finally { vi.useRealTimers(); }
    });

    it('any other fix says that the agent is starting; an opened sign-in says nothing yet', async () => {
        for (const [cause, said] of [['too-old', 'The agent is starting.'], ['no-conversation', 'The agent is starting.'], ['signed-out', undefined]] as const) {
            act(() => root.render(<StartFailureCard key={cause} failure={failure(cause)} onFix={async () => ({ ok: true })} />));
            await press('[data-action="start-fix"]');
            expect(q('[data-start-done]')?.textContent, cause).toBe(said);
        }
    });
});

describe('who may press it', () => {
    const HOST = [DAMAGED, failure('too-old'), failure('signed-out'), failure('unknown', { install: 'codex' })];
    const session = (f: StartFailure) => ({ running: false, turnState: 'failed', startedAt: 1, pendingApproval: null, plan: null, contextUsed: null, contextSize: null, failure: { reason: 'x', fixes: ['Restart'], start: f } }) as unknown as LiveSession;
    const phone = (f: StartFailure, more: Partial<Parameters<typeof MobileAgent>[0]>) => {
        const detail: AgentDetail = { agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' } as AgentDetail['agent'], session: session(f), rows: [], turns: 0, cost: null, refusal: null };
        act(() => root.render(<MobileAgent detail={detail} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} onFixStart={async () => ({ ok: true })} hostName="studio" {...more} />));
    };

    it('what is of the machine itself: a one-workspace guest and one that may only look read who can do it', () => {
        for (const f of HOST) for (const may of ['workspace', 'look'] as const) expect(insteadOfButton(f, 'studio', may)).toBe(WHO);
        for (const f of HOST) expect(insteadOfButton(f, 'studio', 'all')).toBeUndefined();
        for (const cause of ['unknown', 'settings', 'no-conversation'] as const) for (const may of ['all', 'workspace', 'look'] as const) expect(insteadOfButton(failure(cause), 'studio', may)).toBeUndefined();
    });

    it('on the phone: no button and no Start, only the sentence', () => {
        for (const more of [{ fullControl: false }, { readOnly: true }]) for (const f of HOST) {
            phone(f, more);
            expect(buttons()).toEqual([]);
            expect(q('[data-start-instead]')?.textContent).toBe(WHO);
            expect(q('[data-action="start-agent"]')).toBeNull();
        }
    });

    it('CONTROL: a one-workspace guest may try again; full control of the workstation has the repair', () => {
        phone(failure('unknown'), { fullControl: false });
        expect(buttons()).toEqual(['Try again']);
        phone(failure('unknown'), { readOnly: true });
        expect(buttons()).toEqual([]);
        expect(q('[data-start-instead]')).toBeNull();
        phone(DAMAGED, {});
        expect(buttons()).toEqual(['Repair it']);
    });

    const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const };
    const fix = () => Promise.resolve({ ok: true as const });
    const chat = (may: WindowMay) => {
        const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext({ agent, session: session(DAMAGED), rows: [] }), messages: [] };
        return <ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onFixStart={fix} startInstead={insteadOfButton(DAMAGED, 'studio', may)} />;
    };
    const view = (may: WindowMay) => (
        <AgentView agent={{ ...agent, cwd: '/w/orbit', instructions: null }} session={session(DAMAGED)} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 2_000}
            ops={{ mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps} onFixStart={fix} startInstead={insteadOfButton(DAMAGED, 'studio', may)} />
    );

    for (const [name, draw] of [['the desktop chat', chat], ['the Agent view', view]] as const) {
        it(`${name}: set to look only and back while it is open, it follows at once`, () => {
            for (const [may, shown] of [['all', true], ['look', false], ['all', true], ['workspace', false]] as const) {
                act(() => root.render(draw(may)));
                expect(q('[data-action="start-fix"]') !== null, may).toBe(shown);
                expect(q('[data-start-instead]')?.textContent, may).toBe(shown ? undefined : WHO);
            }
        });
    }

    it('is wired: the phone’s page and the desktop’s shell say what this window may', () => {
        const page = /<MobileAgent\s[^]*?\n {12}\/>/.exec(readFileSync('src/renderer/App.tsx', 'utf8'))?.[0] ?? '';
        expect(page).toContain('fullControl={!remote.state || hasFullControl(remote.state)}');
        expect(readFileSync('src/renderer/Shell.tsx', 'utf8')).toContain("readOnly ? 'look' : scoped ? 'workspace' : 'all'");
    });
});
