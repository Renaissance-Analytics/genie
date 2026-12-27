import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_WIDER_DECK_PREFIX, widerDeckItem, widerIn } from '../src/core/agent-arrivals.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';

/** What somebody else let an agent do is counted with the rest that needs the person (Tynn #1277), with the same two answers as its page. */
const agent = { id: 'agent_a', name: 'atlas', workspaceId: 'ws' } as never;
const item = widerDeckItem(agent, { by: 'Sam', at: '2026-12-24T09:00:00Z', words: 'may use every tool', token: 'abc123' }, 5);
const ports = (agentWider?: DeckAnswerPorts['agentWider']) => ({ deckItems: () => [item], ...(agentWider ? { agentWider } : {}) }) as unknown as DeckAnswerPorts;

describe('the notice', () => {
    it('says who, which agent and what, and needs an answer', () => {
        expect(item).toMatchObject({ id: `${AGENT_WIDER_DECK_PREFIX}agent_a:abc123`, notice: 'action', agentId: 'agent_a', title: 'Sam changed atlas: it may use every tool', at: Date.parse('2026-12-24T09:00:00Z') });
        expect(item.answer).toMatchObject({ options: [{ id: 'allow', label: 'Allow' }, { id: 'keep', label: 'Keep mine on this computer' }] });
    });
    it('nobody named, no time: still a whole sentence', () => {
        expect(widerDeckItem(agent, { by: null, at: null, words: 'may use every tool', token: 't' }, 5)).toMatchObject({ title: 'Somebody changed atlas: it may use every tool', at: 5 });
    });
    it.each(['allow', 'keep'] as const)('%s goes with the very line it showed', async (choice) => {
        expect(resolveDeckAnswer(item, choice, '')).toEqual({ kind: 'agent-wider', agentId: 'agent_a', token: 'abc123', choice });
        const word = vi.fn(async () => ({ ok: true as const }));
        await answerDeck({ kind: 'deck.answer', item, optionId: choice } as never, ports(word));
        expect(word.mock.calls).toEqual([['agent_a', choice, 'abc123']]);
    });
    it('a refusal is said in its words; who has no full control of this Genie may not say it', async () => {
        await expect(answerDeck({ kind: 'deck.answer', item, optionId: 'allow' } as never, ports(async () => ({ ok: false, reason: 'It changed.' })))).rejects.toThrow('It changed.');
        await expect(answerDeck({ kind: 'deck.answer', item, optionId: 'allow' } as never, ports())).rejects.toThrow(/full control/);
    });
    it.each(['q_1', AGENT_WIDER_DECK_PREFIX, `${AGENT_WIDER_DECK_PREFIX}agent_a`, `${AGENT_WIDER_DECK_PREFIX}agent_a:`, `${AGENT_WIDER_DECK_PREFIX}:t`])('%s names no line', (id) => { expect(widerIn(id)).toBeNull(); });
});

it('only full control of this Genie carries the word, and the notice is among those genie-host counts', () => {
    const read = (file: string) => readFileSync(new URL(`../src/main/${file}`, import.meta.url), 'utf8');
    expect(read('features-host.ts')).toMatch(/hasFullControl\(context\) \? \{\} : \{[^}]*agentWider: undefined/);
    expect(read('genie-host.ts')).toMatch(/notices: \[[^\]]*\.\.\.agentsWider\(\)/);
});
