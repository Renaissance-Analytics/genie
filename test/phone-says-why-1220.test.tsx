// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { explainProviderStop } from '../src/core/provider-stops.js';
import type { LiveSession } from '../src/core/roster.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';

/**
 * THE PHONE SAYS WHY AN AGENT IS BROKEN (follows Tynn #1220). A failure with a card (Claude Code did not start) had its reason in
 * the phone's chat; every other one was only the word "broken" beside the name. The phone says what the desktop's chat says.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

const session = (over: object): LiveSession => ({ running: false, turnState: 'failed', startedAt: 1, pendingApproval: null, failure: null, plan: null, contextUsed: null, contextSize: null, ...over }) as unknown as LiveSession;
const WHY = 'The Codex settings have an entry Codex cannot read.';
const NOTE = 'Genie does not switch this entry off: it is not a server.';
const atStart = (over: object = {}) => session({ failure: { reason: WHY, fixes: ['Restart'], atStart: true, ...over } });
const detail = (s: LiveSession | null): AgentDetail => ({ agent: { id: 'a1', name: 'atlas', provider: 'codex', fidelity: 'declared', cwd: '/w' }, session: s, rows: [], turns: 0, cost: null, refusal: null }) as unknown as AgentDetail;
const show = (s: LiveSession | null, over: Partial<Parameters<typeof MobileAgent>[0]> = {}) =>
    act(() => root.render(<MobileAgent detail={detail(s)} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} hostName="studio" {...over} />));
const q = (sel: string) => box.querySelector<HTMLElement>(sel);
const why = () => q('[data-mobile-failure]');

describe('the phone’s chat says why an agent is broken', () => {
    it('it did not start: the sentence, without the word the header already has, and Start', () => {
        show(atStart());
        expect(q('header [data-running]')?.textContent).toBe('broken');
        expect(why()?.textContent).toBe(WHY);
        expect(q('[data-action="start-agent"]')).not.toBeNull();
    });

    it('why Genie does not put it right stands under the sentence', () => {
        show(atStart({ note: NOTE }));
        expect(why()?.textContent).toContain(WHY);
        expect(why()?.querySelector('[data-failure-note]')?.textContent).toBe(NOTE);
    });

    it('a turn failed while the agent still runs: the reason, and it can still be written to', () => {
        show(session({ running: true, failure: { reason: 'the provider broke', fixes: ['Restart'] } }));
        expect(why()?.textContent).toBe('the provider broke');
        expect(q('[data-mobile-composer]')).not.toBeNull();
    });

    it('its provider stopped it: what that means and how often, never the bare code', () => {
        const stop = { ...explainProviderStop('cyberPolicy', { providerMessage: 'Blocked by policy.' }), count: 3 };
        show(session({ running: true, failure: { reason: 'cyberPolicy', fixes: ['Restart'] }, providerStop: stop }));
        expect(why()?.textContent).toContain(stop.words);
        expect(why()?.textContent).toContain('3 times');
        expect(why()?.querySelector('[data-provider-message]')?.textContent).toBe('Blocked by policy.');
        expect(why()?.textContent).not.toContain('cyberPolicy');
    });

    it('a phone that only reads has the reason too', () => {
        show(atStart({ note: NOTE }), { readOnly: true });
        expect(why()?.textContent).toContain(WHY);
        expect(why()?.textContent).toContain(NOTE);
    });

    it('CONTROL: a failure with a card has the card alone', () => {
        show(session({ failure: { reason: 'Words.', fixes: ['Restart'], start: { cause: 'unknown', words: 'Words.', said: [], ended: 'exit code 1' } } }));
        expect(q('[data-mobile-start-failure]')).not.toBeNull();
        expect(why()).toBeNull();
    });

    it('CONTROL: one held by its limit has the limit’s own line alone', () => {
        show(session({ running: true, failure: { reason: 'the limit', fixes: [] }, limit: { state: 'needs-person', message: 'out of usage credits' } }));
        expect(q('[data-mobile-limit]')).not.toBeNull();
        expect(why()).toBeNull();
    });

    it('CONTROL: nothing is said of an agent that runs, that has ended, or that is about to start again', () => {
        show(session({ running: true, turnState: 'idle' }));
        expect(why()).toBeNull();
        show(session({ turnState: 'stopped' }));
        expect(why()).toBeNull();
        show(atStart(), { coming: { phase: 'starting', words: 'Genie starts it in a moment.' } });
        expect(why()).toBeNull();
    });
});
