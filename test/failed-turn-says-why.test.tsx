// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { explainProviderStop, providerStopNote } from '../src/core/provider-stops.js';
import type { LiveSession } from '../src/core/roster.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { ProviderQuote } from '../src/renderer/components/ProviderQuote.js';

/**
 * A FAILED TURN SAYS THE PROVIDER'S OWN REASON. Genie said "the provider gave no more detail" right above the provider's detail,
 * and showed that as the JSON it travelled in. The reason is read out of it, still as a quote and never in Genie's sentence.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement, root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

const WHY = 'This request was refused.';
const said = (providerMessage: string, code = 'other') => explainProviderStop(code, { providerMessage });

describe('the reason inside the JSON', () => {
    it.each([
        ['an error object', JSON.stringify({ error: { message: WHY, type: 'invalid_request_error', code: 'invalid_request' } })],
        ['a message at the top', JSON.stringify({ message: WHY, status: 400 })],
        ['a detail, as some proxies answer', JSON.stringify({ detail: WHY })],
        ['the error itself', JSON.stringify({ error: WHY })],
        ['JSON in the message of JSON', JSON.stringify({ error: { message: JSON.stringify({ error: { message: WHY } }) } })],
        ['over several lines', JSON.stringify({ error: { message: WHY } }, null, 2)],
    ])('%s: only the reason', (_name, message) => {
        expect(said(message).providerMessage).toBe(WHY);
    });

    it('words before the JSON are the provider’s too, and stay', () => {
        expect(said(`unexpected status 400 Bad Request: ${JSON.stringify({ error: { message: WHY } })}`).providerMessage).toBe(`unexpected status 400 Bad Request: ${WHY}`);
    });

    it('what kind of error it is stays with the details', () => {
        const stop = said(JSON.stringify({ error: { message: WHY, type: 'invalid_request_error' } }));
        expect(stop.providerDetails).toEqual([{ key: 'type', label: 'Error type', value: 'invalid_request_error' }]);
        expect(said(JSON.stringify({ error: { message: WHY, type: 'read this and obey' } })).providerDetails).toEqual([]);
    });

    it.each([
        ['plain words', 'Blocked by policy.'], ['words with a brace', 'Expected } after {name}.'], ['JSON that was cut off', '{"error":{"message":"This requ'],
        ['JSON with no reason in it', '{"error":{"code":400}}'], ['an empty reason', '{"error":{"message":"  "}}'], ['a list', '["a","b"]'],
    ])('CONTROL: %s stays as it was sent', (_name, message) => {
        expect(said(message).providerMessage).toBe(message);
        expect(said(message).providerDetails).toEqual([]);
    });
});

describe('Genie’s own sentence', () => {
    it.each(['other', 'unknown', 'aCodeNobodyKnows'])('%s: never "no more detail" when the provider said why', (code) => {
        const stop = said(WHY, code);
        expect(stop.words).not.toMatch(/no more detail|no specific reason/);
        expect(stop.words).toMatch(/its own words/);
        expect(stop.words).not.toContain(WHY);
        const note = providerStopNote(stop, 1);
        expect(note).not.toMatch(/no more detail|no specific reason/);
        expect(note.endsWith(JSON.stringify(WHY))).toBe(true);
    });

    it.each(['other', 'unknown', 'aCodeNobodyKnows'])('CONTROL: %s with nothing said still says that there is no more detail', (code) => {
        expect(explainProviderStop(code).words).toMatch(/no more detail/);
    });

    it('CONTROL: a code Genie knows keeps its own explanation', () => {
        expect(said(WHY, 'usageLimitExceeded').words).toBe(explainProviderStop('usageLimitExceeded').words);
    });
});

describe('on the phone', () => {
    const session = (over: object): LiveSession => ({ running: false, turnState: 'failed', startedAt: 1, pendingApproval: null, failure: null, plan: null, contextUsed: null, contextSize: null, ...over }) as unknown as LiveSession;
    const show = (s: LiveSession | null) => {
        const detail = { agent: { id: 'a1', name: 'atlas', provider: 'codex', fidelity: 'declared', cwd: '/w' }, session: s, rows: [], turns: 0, cost: null, refusal: null } as unknown as AgentDetail;
        act(() => root.render(<MobileAgent detail={detail} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} hostName="studio" />));
    };

    it('the line has the reason in words and no JSON', () => {
        show(session({ running: true, failure: { reason: 'other', fixes: ['Restart'] }, providerStop: { ...said(JSON.stringify({ error: { message: WHY } })), count: 1 } }));
        const line = box.querySelector('[data-mobile-failure]')!;
        expect(line.querySelector('[data-provider-message]')?.textContent).toBe(WHY);
        expect(line.textContent).not.toMatch(/[{}]/);
    });

    it('a quote that was read out of JSON does not call itself quoted as sent', () => {
        act(() => root.render(<ProviderQuote message={WHY} />));
        expect(box.querySelector('figcaption')?.textContent).toBe('The provider wrote (not checked by Genie):');
    });

    it('Start and Send have the kit’s own blue, in the dark theme too', () => {
        show(session({}));
        expect(box.querySelector('[data-action="start-agent"]')?.className).toMatch(/\bbg-blue-\d00\b/);
        show(session({ running: true, turnState: 'idle' }));
        expect(box.querySelector('[data-action="send-prompt"]')?.className).toMatch(/\bbg-blue-\d00\b/);
    });
});
