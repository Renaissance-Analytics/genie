// @vitest-environment happy-dom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { explainProviderStop, providerStopNote } from '../src/core/provider-stops.js';
import { mintAgentId } from '../src/core/identity.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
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

    // Genie cannot tell a refused request from a network fault here, and "change approach" is wrong for the second.
    it.each(['other', 'unknown', 'aCodeNobodyKnows'])('%s: both ways out, for the person and for the agent', (code) => {
        const stop = said(WHY, code), note = providerStopNote(stop, 2);
        expect(stop.words.endsWith('Read the reason: if it is about the request, the agent should change it; otherwise try again.')).toBe(true);
        expect(note).toContain('Read the reason: if it is about the request, change it; otherwise try again.');
        for (const text of [stop.words, note]) expect(text).not.toMatch(/change approach|do not repeat/i);
    });

    it('CONTROL: the agent is still told to leave the step out after a stop Genie knows', () => {
        expect(providerStopNote(said(WHY, 'cyberPolicy'), 1)).toContain('Do not repeat or reword what triggered it: leave that step out, say so to whoever asked for it, and go on with the rest.');
    });
    // Its mail is given to it again whole (Tynn #1804), so it is not told to leave out what it then gets.
    it.each(['other', 'aCodeNobodyKnows'])('%s without a reason: the agent hears only that the turn did not finish', (code) => {
        const note = providerStopNote(explainProviderStop(code), 1);
        expect(note.endsWith(' That turn did not finish.')).toBe(true);
        expect(note).not.toMatch(/repeat or reword|leave that step out|change approach/i);
    });

    // This row has no room for the quote, so it must not point at one. Only these three stops reach it, and each has its own words.
    it.each(['refusal', 'max_tokens', 'max_turn_requests'] as const)('the row for a turn that ended without an error (%s) never points at words it does not show', async (stopReason) => {
        const dir = mkdtempSync(join(tmpdir(), 'genie2-stop-row-')), store = openDurableStore(dir), id = mintAgentId();
        let events: DriverEvents = {};
        const session = new AgentSession({
            agentId: id, cwd: dir, store, processTree: { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) },
            driverFactory: (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; },
        });
        try {
            session.start();
            session.prompt('write it', 'you');
            events.onTurnEnd?.({ stopReason, isError: false, raw: stopReason, failure: { kind: 'other', reason: 'other', providerMessage: WHY } });
            await session.settled();
            const rows = JSON.stringify((await openAgentThread(store, id).messages()).map((r) => r.message));
            expect(rows).toContain('Stopped by the provider: ');
            expect(rows).not.toMatch(/its own words|Read the reason/);
        } finally { rmSync(dir, { recursive: true, force: true }); }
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
