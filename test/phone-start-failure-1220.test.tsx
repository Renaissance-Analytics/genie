// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { START_FIXES, type StartCause, type StartFailure } from '../src/core/claude-start-failure.js';
import type { LiveSession } from '../src/core/roster.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import type { FeatureData } from '../src/renderer/features.js';
import { fixStart, phoneStartFixes, type PhoneBridge } from '../src/renderer/start-fix.js';

/**
 * THE PHONE SAYS WHY CLAUDE CODE DID NOT START (Tynn #1220). The desktop chat got a card with the reason, Claude Code's own
 * last lines and one button (#1218). The phone showed nothing in its chat, and a green "running" beside the name: it took any
 * session at all for a running one, and a session that has ended stays, with what it ended on.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

const SAID = "error: unknown option '--made-up'";
const failure = (cause: StartCause): StartFailure => ({ cause, words: `Words of ${cause}.`, said: [SAID], ended: 'exit code 1' });
const session = (over: object): LiveSession => ({ running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, plan: null, contextUsed: null, contextSize: null, ...over }) as unknown as LiveSession;
const quit = (cause: StartCause) => session({ running: false, turnState: 'failed', failure: { reason: `Words of ${cause}.`, fixes: ['Restart'], start: failure(cause) } });
const detail = (s: LiveSession | null): AgentDetail => ({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' } as AgentDetail['agent'], session: s, rows: [], turns: 0, cost: null, refusal: null });
const show = (s: LiveSession | null, over: Partial<Parameters<typeof MobileAgent>[0]> = {}) =>
    act(() => root.render(<MobileAgent detail={detail(s)} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} onFixStart={async () => ({ ok: true })} hostName="studio" {...over} />));
const q = <T extends Element = HTMLElement>(sel: string) => box.querySelector<T>(sel);
const word = () => q('header [data-running]')!;
const actions = () => [...box.querySelectorAll('footer [data-action], [data-mobile-start-failure] [data-action]')].map((b) => b.getAttribute('data-action'));

describe('an agent on the phone is running only while it runs', () => {
    it('its session failed at the start: broken, never running, and no box to write to it', () => {
        show(quit('unknown'));
        expect(word().textContent).toBe('broken');
        expect(word().getAttribute('data-running')).toBe('false');
        expect(word().className).not.toContain('--success');
        expect(q('[data-mobile-composer]')).toBeNull();
    });

    it('its session has ended: not running, with Start', () => {
        show(session({ running: false, turnState: 'stopped' }));
        expect(word().textContent).toBe('not running');
        expect(word().getAttribute('data-running')).toBe('false');
        expect(actions()).toEqual(['start-agent']);
    });

    it('a turn that failed while the agent still runs: broken, and it can still be written to', () => {
        show(session({ turnState: 'failed', failure: { reason: 'the provider broke', fixes: ['Restart'] } }));
        expect(word().textContent).toBe('broken');
        expect(actions()).toEqual(['send-prompt']);
        expect(q('[data-start-failure]')).toBeNull();
    });

    it('CONTROL: one that runs is running, with the box', () => {
        show(session({}));
        expect(word().textContent).toBe('running');
        expect(word().getAttribute('data-running')).toBe('true');
        expect(actions()).toEqual(['send-prompt']);
    });
});

describe('the phone’s chat says why Claude Code did not start', () => {
    for (const cause of ['too-old', 'no-conversation', 'settings', 'unknown'] as const) {
        it(`${cause}: the reason, Claude Code's line, the exit code and the desktop's one button`, async () => {
            const onFixStart = vi.fn(async () => ({ ok: false as const, reason: 'Not this time.' }));
            show(quit(cause), { onFixStart });
            const card = q('[data-mobile-start-failure]');
            for (const words of [`Words of ${cause}.`, SAID, 'exit code 1']) expect(card?.textContent).toContain(words);
            expect(actions()).toEqual(['start-fix']);
            const button = q('[data-action="start-fix"]')!;
            expect(button.textContent).toBe(START_FIXES[cause].label);
            await act(async () => { button.click(); await Promise.resolve(); });
            expect(onFixStart).toHaveBeenCalledWith(START_FIXES[cause].fix);
            expect(q('[data-start-refused]')?.textContent).toBe('Not this time.');
        });
    }

    it('signed out: the reason and its line, then where to sign in, by the name of the machine; nothing to press', () => {
        show(quit('signed-out'));
        const card = q('[data-mobile-start-failure]');
        for (const words of ['Words of signed-out.', SAID, 'exit code 1', 'Sign in again in Genie on studio.']) expect(card?.textContent).toContain(words);
        expect(card?.querySelector('button')).toBeNull();
        // Start could only make it quit again; Genie brings it back once it is signed in.
        expect(actions()).toEqual([]);
    });

    it('CONTROL: another cause has its button and names no machine', () => {
        show(quit('too-old'));
        expect(actions()).toEqual(['start-fix']);
        expect(q('[data-mobile-start-failure]')?.textContent).not.toContain('studio');
    });

    it('a phone that only reads: the reason, and nothing to press', () => {
        show(quit('unknown'), { readOnly: true });
        expect(q('[data-mobile-start-failure]')?.textContent).toContain('Words of unknown.');
        expect(actions()).toEqual([]);
    });

    it('a phone that only reads has no Start for an agent that does not run; one that may write has it (CONTROL)', () => {
        for (const s of [null, session({ running: false, turnState: 'stopped' })]) {
            show(s, { readOnly: true });
            expect(actions()).toEqual([]);
            show(s, { readOnly: false });
            expect(actions()).toEqual(['start-agent']);
        }
    });

    it('its button is tall enough for a thumb', () => {
        show(quit('unknown'));
        expect(q('[data-mobile-start-failure]')?.className).toContain('[&_button]:min-h-11');
    });
});

describe('what the phone’s button does', () => {
    const phone = (refusals: readonly object[] = []) => {
        const did: string[] = [];
        const bridge: PhoneBridge = {
            agents: { restart: async (id, kind) => { did.push(`${kind} ${id}`); return { ok: true }; }, repairClaudeConfig: async (id) => { did.push(`repair ${id}`); return { ok: true, done: true, put: null }; }, switchOffCodexEntry: async (id) => { did.push(`switch off ${id}`); return { ok: true, done: true, off: [] }; } },
            features: { act: async (action) => { did.push(action.kind); return { toolchain: { refusals } } as unknown as FeatureData; } },
        };
        return { did, fixes: phoneStartFixes(bridge, 'studio') };
    };

    it('Try again, a new conversation and the update are done on the host', async () => {
        const { did, fixes } = phone();
        for (const fix of ['retry', 'new-conversation', 'update'] as const) expect(await fixStart('a1', fix, fixes)).toEqual({ ok: true });
        expect(did).toEqual(['graceful a1', 'fresh a1', 'toolchain.update', 'graceful a1']);
    });

    it('a sign-in is never started from a phone, which could not finish it', async () => {
        const { did, fixes } = phone();
        expect(await fixStart('a1', 'sign-in', fixes)).toEqual({ ok: false, reason: 'Sign in again in Genie on studio.' });
        expect(did).toEqual([]);
    });

    it('is wired in the phone’s page, with whether it only reads', () => {
        const page = /<MobileAgent\s[^]*?\n {12}\/>/.exec(readFileSync('src/renderer/App.tsx', 'utf8'))?.[0] ?? '';
        expect(page).toContain('onFixStart={(fix) => fixStart(agentId, fix, phoneStartFixes(bridge, host))}');
        expect(page).toContain('hostName={host}');
        expect(page).toContain('readOnly={look !== null}');
    });
});
