// @vitest-environment happy-dom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { chatMessages } from '../src/core/chat-view.js';
import { readRefusal, refusalLines } from '../src/core/deploy-refusal.js';
import { mintAgentId } from '../src/core/identity.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { readMessagesBefore } from '../src/core/thread-pages.js';
import { RUN_FIELD, threadLogFile, ThreadStore } from '../src/core/thread-store.js';
import { ChatFlyout, ChatMessages } from '../src/renderer/components/ChatFlyout.js';

/** WHAT THE PERSON'S RULES KEPT FROM AN AGENT, IN THE CHAT (Tynn #883; picture g4, picked by the owner, 2026-12-30). */
const PLACE = { id: 'p-1', name: 'pricing', environment: 'Staging', provider: 'laravel-cloud' };
const answer = (over: Record<string, unknown> = {}) => JSON.stringify({ ok: false, error: 'The rules here do not let an agent do this. Nothing was done.', state: 'refused', by: 'rules', deed: 'first', place: PLACE, from: { of: 'repo', repo: 'https://git.example/team/engines.git' }, ...over });
const call = (id: string, name: string | null, title: string | null = name): StreamEvent => ({ kind: 'tool', toolCallId: id, name, title, status: 'in_progress', toolKind: null, rawInput: { action: 'deploy' } });
/** Claude Code's answer names no tool: only the call before it did. */
const said = (id: string, output: string, name: string | null = null): StreamEvent => ({ kind: 'tool', toolCallId: id, name, title: null, status: 'completed', toolKind: null, rawInput: null, output });
const chat = (...events: StreamEvent[]) => chatMessages({ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: null, rows: events.map((event, i) => ({ id: `r${i}`, event, at: 1000 + i })) });

describe('which answer of a tool is drawn', () => {
    it.each(['mcp__genie__deploy', 'genie.deploy', 'genie-own.deploy'])('one of %s that the rules refused', (name) => {
        const got = chat(call('c', name), said('c', answer()));
        expect(got).toMatchObject([{ id: 'r1', who: 'system', text: 'Your rules for engines keep the first deploy for you. Nothing was done.', refusal: { rule: 'first', place: PLACE } }]);
    });
    it('a call named only by its title, and an answer with the name on it', () => {
        expect(chat(call('c', null, 'mcp__genie__deploy'), said('c', answer()))).toHaveLength(1);
        expect(chat(said('c', answer(), 'genie.deploy'))).toHaveLength(1);
    });
    it('an answer that failed, as the programs hand it on: with a frame, or with words before it', () => {
        for (const text of [`\`\`\`\n${answer()}\n\`\`\``, `Error: ${answer()}`]) expect(chat(call('c', 'mcp__genie__deploy'), { ...said('c', text), status: 'failed' } as StreamEvent), text.slice(0, 8)).toMatchObject([{ refusal: { rule: 'first' } }]);
    });
    it('no other tool, however it answers', () => {
        for (const name of ['mcp__other__deploy', 'Bash', 'deploy']) expect(chat(call('c', name), said('c', answer()))).toEqual([]);
        expect(chat(said('c', answer()))).toEqual([]);
        expect(chat(call('c', 'mcp__genie__deploy'), call('d', 'Bash'), said('d', answer()))).toEqual([]);
    });
    it('no other answer of it: one that waits, one refused for another reason, or one that does not say all of it', () => {
        for (const other of [{ state: 'waiting' }, { by: undefined }, { by: 'genie' }, { place: undefined }, { place: { ...PLACE, provider: 'toString' } }, { place: { ...PLACE, name: 'x'.repeat(500) } }, { deed: 'everything' }, { deed: 'toString' }, { from: { of: 'repo' } }]) expect(chat(call('c', 'mcp__genie__deploy'), said('c', answer(other)))).toEqual([]);
        expect([readRefusal(undefined), readRefusal('refused'), readRefusal('"refused"'), readRefusal('["refused"]')]).toEqual([null, null, null, null]);
    });
    it('once for one call', () => { expect(chat(call('c', 'mcp__genie__deploy'), said('c', answer()), said('c', answer()))).toHaveLength(1); });
    it('says whose rules, and what they keep', () => {
        const lines = (over: Record<string, unknown>) => refusalLines(readRefusal(answer(over))!);
        expect(lines({ from: { of: 'workspace' }, deed: 'destroy', place: { ...PLACE, environment: null } })).toEqual({ what: 'Destroy services', why: 'Your rules keep destroying services for you. Nothing was done.' });
        expect(lines({ from: { of: 'place', placeId: 'p-1' }, deed: 'notKnown' })).toEqual({ what: 'Price not known, Staging', why: 'Your rules for this service keep what has no known price for you. Nothing was done.' });
    });
});

describe('older messages', () => {
    it('a page read from the log keeps the card, and no other call of a tool', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-refusal-'));
        try {
            const id = mintAgentId(), file = threadLogFile(dir, id);
            const rows = [{ kind: 'turn', n: 1, by: 'you' }, { kind: 'message', speaker: 'you', peerName: null, text: 'Put it live.' }, call('b', 'Bash'), said('b', 'the rules refused it'), call('c', 'mcp__genie__deploy'), said('c', answer()), { kind: 'message', speaker: 'agent', peerName: null, text: 'I may not.' }];
            await mkdir(dirname(file), { recursive: true });
            await writeFile(file, rows.map((message, i) => `${JSON.stringify({ position: i + 1, message: { ...message, [RUN_FIELD]: 'run-old' }, recorded_at: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString() })}\n`).join(''));
            const page = await readMessagesBefore(new ThreadStore(dir), id, { before: null });
            expect(page.rows.flatMap(({ event }) => (event.kind === 'tool' ? [event.toolCallId] : []))).toEqual(['c', 'c']);
            expect(chat(...page.rows.map(({ event }) => event)).map((m) => m.refusal?.rule ?? m.text)).toEqual(['Put it live.', 'first', 'I may not.']);
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});

describe('the card', () => {
    const draw = (onOpenDeployment?: (placeId: string) => void) => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const host = document.createElement('div'), root = createRoot(host);
        act(() => root.render(<ChatMessages messages={chat(call('c', 'mcp__genie__deploy'), said('c', answer()))} thread={null} refs={{ files: false, agents: [], workspaces: [] }} mailOnly={false} onOpenDeployment={onOpenDeployment} />));
        return { host, end: () => act(() => root.unmount()) };
    };
    it('stands in the chat, and its button opens that place', () => {
        const open = vi.fn(), { host, end } = draw(open), card = host.querySelector('[data-deploy-refusal="first"]')!;
        expect(['pricing', 'First deploy, Staging', 'Not allowed', 'Your rules for engines keep the first deploy for you. Nothing was done.'].filter((words) => !card.textContent!.includes(words))).toEqual([]);
        (card.querySelector('[data-action="open-deployment"]') as HTMLElement).click();
        expect(open.mock.calls).toEqual([['p-1']]);
        end();
    });
    it('has no button where there is nowhere to open it', () => { const { host, end } = draw(); expect(host.querySelector('[data-action="open-deployment"]')).toBeNull(); expect(host.querySelector('[data-deploy-refusal]')).not.toBeNull(); end(); });
    it('stands in the chat beside the page too, which draws with the way to open a deployment and without it', () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const open = vi.fn(), thread = { agentId: 'agent_a', name: 'atlas', fidelity: 'declared' as const, unread: null, messages: chat(call('c', 'mcp__genie__deploy'), said('c', answer())) };
        const beside = (over: { onOpenDeployment?: (placeId: string) => void }) => {
            const host = document.createElement('div'), root = createRoot(host);
            act(() => root.render(<ChatFlyout thread={thread} onSend={() => undefined} onClose={() => undefined} widthStorage={null} {...over} />));
            const button = host.querySelector<HTMLElement>('[data-deploy-refusal="first"] [data-action="open-deployment"]'), drawn = host.querySelector('[data-deploy-refusal]') !== null;
            button?.click(); act(() => root.unmount());
            return [drawn, button !== null];
        };
        expect([beside({ onOpenDeployment: open }), beside({}), open.mock.calls]).toEqual([[true, true], [true, false], [['p-1']]]);
    });
});
