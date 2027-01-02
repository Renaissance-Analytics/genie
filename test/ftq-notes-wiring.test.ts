import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatCommsOf, chatThreadFrom } from '../src/core/chat-view.js';
import { mintAgentId } from '../src/core/identity.js';
import { composeServices } from './helpers/compose-alone.js';
import { type ComposedServices } from '../src/main/compose.js';
import { handleFeatureAction } from '../src/main/feature-ipc.js';
import type { QuestionWindow } from '../src/main/question-window.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

/**
 * EVERY QUESTION'S NOTE SURVIVES EVERY HOP (the owner, 2026-10-14, on beta.26: "I should have a note section for every
 * question asked … Look at the old FTQ interface"; and "I click the answer button but nothing happens"). The form's notes
 * go: QuestionForm → question-main (`bridge.answer`) → the preload (`genieQuestion.answer`, channel `question:answer`) →
 * main's IPC handler → QuestionWindow.answer → main.ts's `deck.answerForm` action → resolveDeckForm → the attention store
 * → the agent's inbox. In the Deck: Deck → Shell → App.tsx's `deck.answerForm` → the same feature action. A hop that
 * drops `notes` turns a note-only answer into a refusal, which is the "nothing happens" the owner saw.
 */
const ipc = vi.hoisted(() => ({
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    exposed: new Map<string, Record<string, (...args: unknown[]) => unknown>>(),
    invoked: [] as unknown[][],
}));
vi.mock('electron', () => ({
    ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => { ipc.handlers.set(channel, fn); } },
    ipcRenderer: { invoke: (...args: unknown[]) => { ipc.invoked.push(args); return Promise.resolve({ ok: true }); }, on: () => {}, removeListener: () => {} },
    contextBridge: { exposeInMainWorld: (name: string, api: Record<string, (...args: unknown[]) => unknown>) => { ipc.exposed.set(name, api); } },
    BrowserWindow: class {},
    screen: {},
    shell: {},
}));

describe('another machine’s question: its IPC carries one note per question', () => {
    // This machine's answers go to genie-host over the window's frame port since 2f-1 (Tynn #912): renderer/question-bridge.ts,
    // pinned with its notes in split-2f-question-window.test.ts. Another machine's still crosses to main, notes and all.
    it('the preload sends the notes on the channel main handles, and main hands them to the window’s controller', async () => {
        const { electronQuestionWindow } = await import('../src/main/question-window-electron.js');
        await import('../src/main/question-preload.js');
        const answered: unknown[][] = [];
        const ctl = { answer: async (...args: unknown[]) => { answered.push(args); return { ok: true }; } } as unknown as QuestionWindow;
        electronQuestionWindow({ here: '/genie/main', preload: '/genie/main/question-preload.cjs', controller: () => ctl, owns: () => true });

        // The page's call, through the preload.
        const api = ipc.exposed.get('genieQuestion')!;
        await api.remote!({ kind: 'answer', id: 'remote:1:q', selections: [['A'], []], notes: ['', 'neither — use C'] });
        expect(ipc.invoked).toEqual([['question:remote', { kind: 'answer', id: 'remote:1:q', selections: [['A'], []], notes: ['', 'neither — use C'] }]]);

        // Every channel the preload invokes is one main registered — a mismatch would make Answer silently do nothing.
        await api.current!();
        await api.later!();
        const channels = ipc.invoked.map((call) => call[0]);
        expect(channels).toEqual(['question:remote', 'question:current', 'question:later']);
        for (const channel of channels) expect(ipc.handlers.has(channel as string)).toBe(true);

        // Main's handler, given what the preload sent: the notes reach the controller, in order; a non-string is no note.
        await ipc.handlers.get('question:remote')!({}, { kind: 'answer', id: 'remote:1:q', selections: [['A'], []], notes: ['', 'neither — use C'] });
        await ipc.handlers.get('question:remote')!({}, { kind: 'answer', id: 'remote:1:q', selections: [['A']], notes: [42] });
        // An answer to an older version of the question says which (Tynn #1250).
        await ipc.handlers.get('question:remote')!({}, { kind: 'answer', id: 'remote:1:q', selections: [['A']], notes: ['as it was'], revision: 2 });
        // ...and the images pasted into the notes (Tynn #1105), none here; then the version, when it was named.
        expect(answered).toEqual([[[['A'], []], ['', 'neither — use C'], 'remote:1:q', [], undefined], [[['A']], [''], 'remote:1:q', [], undefined], [[['A']], ['as it was'], 'remote:1:q', [], 2]]);
    });
});

describe('main and the renderers pass notes, never drop them', () => {
    const strip = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '')).join('\n');
    it('main.ts: the window’s answer becomes deck.answerForm WITH the notes (and no overall note — the form has none)', () => {
        const main = strip('../src/main/main.ts');
        // Another machine's question (Tynn #726) is answered on that machine, with the same notes. This machine's is the page's
        // features.act over the one protocol (Tynn #912, 2f-1): main answers none, and no engine route is left for it.
        // With the images pasted into the notes (Tynn #1105).
        expect(main.match(/answer:\s*\(item,\s*selections,\s*notes,\s*images\)\s*=>\s*remoteQuestions\.act\(item,\s*\{\s*kind:\s*'deck\.answerForm',\s*selections,\s*notes,\s*images\s*\}\)/g) ?? []).toHaveLength(1);
        expect(main).not.toContain('engine.featureQuestion');
        expect(strip('../src/main/session-engine-server.ts')).not.toContain('engine.featureQuestion');
        // The page's answer: the Deck's own action, with the notes and no overall note (question-bridge.ts).
        expect(strip('../src/renderer/question-bridge.ts')).toMatch(/kind: 'deck\.answerForm', item: deckItemRef\(\{ \.\.\.item, \.\.\.older \}\), selections, notes, note: ''/);
    });
    it('App.tsx: the Deck’s form, and the phone’s (Tynn #652), become deck.answerForm WITH the notes — one call, in renderer/deck-answer.ts', () => {
        const app = strip('../src/renderer/App.tsx');
        expect(app.match(/answerDeckForm\([^)]*item,\s*selections,\s*notes,\s*images\)/g) ?? []).toHaveLength(2);
        const answer = strip('../src/renderer/deck-answer.ts');
        // The images pasted into the notes (Tynn #1105) go with it, only when there are some.
        expect(answer.match(/act\(\{\s*kind:\s*'deck\.answerForm',\s*item,\s*selections,\s*notes,\s*note:\s*'',\s*\.\.\.\(images && images\.length > 0 \? \{ images \} : \{\}\)\s*\}\)/g) ?? []).toHaveLength(1);
    });
    it('question-main.tsx: the window’s page sends the notes over the bridge — for the question they were written in', () => {
        const page = strip('../src/renderer/question-main.tsx');
        // The window holds a queue (ftq-queue.test.tsx): an answer names its question, so any of them can be answered.
        // ...with the images pasted into its notes (Tynn #1105), and the version answered when it is an older one (Tynn #1250).
        expect(page.match(/bridge\.answer\(selections,\s*notes,\s*id,\s*images,\s*revision\)/g) ?? []).toHaveLength(1);
    });
});

describe('the feature action, end to end into the agent’s inbox', () => {
    const pty: PtyPort = {
        open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
        write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
    };
    let dir: string;
    let services: ComposedServices;
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie2-ftq-notes-'));
        services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0 });
    });
    afterEach(async () => {
        await services.shutdown();
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    it('a note-only answer is ACCEPTED and the agent reads that note under its question', async () => {
        const agent = mintAgentId();
        const asked = await services.attention.ask({
            agentId: agent, agentName: 'kai', workspaceId: 'tynn',
            questions: [
                { header: 'Workers', question: 'How many workers?', options: [{ label: '4' }, { label: '8' }] },
                { header: 'Scope', question: 'Which suites?', options: [{ label: 'unit' }, { label: 'e2e' }], multiSelect: true },
            ],
        }, { userActive: true });
        const item = services.deckItems().find((i) => i.id === asked.questionId)!;
        expect(item.answer.kind).toBe('form');

        await handleFeatureAction(services, { kind: 'deck.answerForm', item, selections: [['4'], []], notes: ['', 'only if it is quick'], note: '' }, { toolStatuses: null, knowledgeQuery: '' });

        expect(services.attention.pending().map((q) => q.id)).not.toContain(asked.questionId);
        const [mail] = (await services.inbox.receive({ participant: agent })).messages;
        expect(mail!.text).toContain('- **Scope** — Which suites?\n  → (no option chosen)\n  Note: only if it is quick');
    });

    /*
     * THE ANSWER SHOWS IN THE CHAT the moment it is sent (beta.33 item 7; the owner: "I did not see the msg post from
     * answering the FTQ appear"). The agent got it; the chat did not, because main's detail dropped the person's mail.
     * Here the same path main takes — the agent's mail as `chatCommsOf` hands it to the chat — with the inbox the answer
     * really went into, before the agent has read anything.
     */
    it('the answer is in the asking agent’s chat at once — who it is from, the question, the option chosen and the note', async () => {
        const agent = mintAgentId();
        const asked = await services.attention.ask({
            agentId: agent, agentName: 'kai', workspaceId: 'tynn',
            questions: [{ header: 'Workers', question: 'How many workers?', options: [{ label: '4' }, { label: '8' }] }],
        }, { userActive: true });
        const item = services.deckItems().find((i) => i.id === asked.questionId)!;
        await handleFeatureAction(services, { kind: 'deck.answerForm', item, selections: [['4']], notes: ['the box has 4 cores'], note: '' }, { toolStatuses: null, knowledgeQuery: '' });

        const thread = chatThreadFrom({
            agent: { id: agent, name: 'kai', provider: 'claude', fidelity: 'declared' },
            session: null, rows: [],
            comms: chatCommsOf(services.inbox.involving(agent, 50)),
        }, agent, [], () => 0);
        const answer = thread.messages.filter((m) => m.who === 'mail');
        expect(answer).toHaveLength(1);
        expect(answer[0]!.from).toBe('you → kai');
        expect(answer[0]!.text).toContain(`Answer to your question ${asked.questionId}:`);
        expect(answer[0]!.text).toContain('- **Workers** — How many workers?\n  → 4\n  Note: the box has 4 cores');
    });

    it('control: a question with neither an option nor a note is refused by name, and the question stays asked', async () => {
        const agent = mintAgentId();
        const asked = await services.attention.ask({
            agentId: agent, agentName: 'kai', workspaceId: 'tynn',
            questions: [
                { header: 'Workers', question: 'How many workers?', options: [{ label: '4' }, { label: '8' }] },
                { header: 'Scope', question: 'Which suites?', options: [{ label: 'unit' }, { label: 'e2e' }], multiSelect: true },
            ],
        }, { userActive: true });
        const item = services.deckItems().find((i) => i.id === asked.questionId)!;
        await expect(handleFeatureAction(services, { kind: 'deck.answerForm', item, selections: [['4'], []], notes: ['', '  '], note: '' }, { toolStatuses: null, knowledgeQuery: '' })).rejects.toThrow('Scope needs an option, a note or an image');
        expect(services.attention.pending().map((q) => q.id)).toContain(asked.questionId);
    });
});
