import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { ChatCarriedRow } from '../src/renderer/components/ChatFlyout.js';

/** Genie's request to start background work again is written for the agent: the chat has one line of it (Tynn #1119). */
const agent = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' }), fidelity: 'declared' as const };
const LINE = 'Genie asked atlas to start its background work again';
const REQUEST = 'You were restarted.\n- a1: the helper';
const read = (...events: StreamEvent[]) => chatMessages({ agent, session: null, rows: events.map((event, i) => ({ id: `r${i}`, event, at: i })) });
const turn = (by: string | null): StreamEvent => ({ kind: 'turn', n: 1, by });
const request: StreamEvent = { kind: 'message', speaker: 'peer', peerName: 'genie', text: REQUEST, foldedAs: LINE };
const says = (text: string): StreamEvent => ({ kind: 'message', speaker: 'agent', peerName: null, text });

describe('what Genie asked of the agent, in the chat', () => {
    it('is closed until it is opened, and has the whole of it', () => {
        const [m] = read(turn('genie'), request, { kind: 'think', text: 'Both are gone.', tokens: null }, says('- a1: resumed'));
        const html = renderToStaticMarkup(<ChatCarriedRow m={m!} />);
        expect(html).toMatch(/^<details(?![^>]* open)/);
        expect(html.slice(0, html.indexOf('</summary>'))).toContain(LINE);
        // It looks like what it is: something that opens (Tynn #1244).
        expect(html.slice(0, html.indexOf('</summary>'))).toMatch(/<span data-opens=""[^>]*><(?:svg|i|span)/);
        const whole = html.slice(html.indexOf('</summary>'));
        for (const part of ['- a1: the helper', 'Both are gone.', '- a1: resumed']) expect(whole).toContain(part);
    });
    it('a reply that goes on is there once, whole', () => {
        const all = read(turn('genie'), request, says('I resumed'), { kind: 'message', speaker: 'agent', peerName: null, text: 'I resumed both.', continues: true });
        expect(all).toHaveLength(1);
        expect(all[0]!.carried!.split('I resumed')).toHaveLength(2);
        expect(all[0]!.carried).toContain('I resumed both.');
    });
    it('what the person sends meanwhile stands in the chat as theirs, and the answer after it still belongs to Genie', () => {
        const yours: StreamEvent = { kind: 'message', speaker: 'you', peerName: null, text: 'what is new?', pending: { id: 'p1', content: null } };
        const all = read(turn('genie'), request, yours, says('I resumed both.'));
        expect(all.map((m) => [m.who, m.text])).toEqual([['system', LINE], ['you', 'what is new?']]);
        expect(all[0]!.carried).toContain('I resumed both.');
        expect(all[0]!.carried).not.toContain('what is new?');
    });
    it('ends with its turn, and with a stop', () => {
        expect(read(turn('genie'), request, turn(null), says('The helper is done.')).map((m) => m.text)).toEqual([LINE, 'The helper is done.']);
        expect(read(turn('genie'), request, { kind: 'stopped', n: 1, by: 'you' }, says('Stopped, as you asked.')).map((m) => m.text)).toEqual([LINE, 'Stopped by you', 'Stopped, as you asked.']);
    });
    it('a request the agent never got is not shown, as any other message that was taken back', () => {
        expect(read({ ...request, pending: { id: 'p1', content: null } }, { kind: 'prompt_delivery', id: 'p1', status: 'discarded' })).toEqual([]);
    });
    it('told to go on (Tynn #1537): inside the line of its own restart, never of an earlier one; not at all when it was taken back', () => {
        const line: StreamEvent = { kind: 'notice', level: 'info', message: 'Started again after the restart: 1 helper. The agent goes on with its work.', chat: true };
        const told: StreamEvent = { kind: 'message', speaker: 'peer', peerName: 'genie', text: 'Go on now.', behind: 'Genie told atlas to go on with its work' };
        const run = { kind: 'run', provider: 'claude' } as unknown as StreamEvent;
        const seen = read(run, line, turn('genie'), told, says('Done.'), run, line, run, turn('genie'), told).filter((m) => m.who !== 'agent').map((m) => [m.text, m.carried]);
        expect(seen).toEqual([[(line as { message: string }).message, 'Go on now.'], [(line as { message: string }).message, undefined], ['Genie told atlas to go on with its work', 'Go on now.']]);
        expect(read(line, { ...told, pending: { id: 'p1', content: null } }, { kind: 'prompt_delivery', id: 'p1', status: 'discarded' }).map((m) => m.carried)).toEqual([undefined]);
    });
    it('CONTROL: what Genie says to an agent for any other reason stays as it was', () => {
        const plain: StreamEvent = { kind: 'message', speaker: 'peer', peerName: 'genie', text: 'Go on.' };
        expect(read(turn('genie'), plain, says('I go on.')).map((m) => [m.who, m.text])).toEqual([['peer', 'Go on.'], ['agent', 'I go on.']]);
    });
});
