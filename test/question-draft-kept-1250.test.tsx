// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { DeckItem, SignalState } from '../src/core/deck.js';
import type { QuestionDraft } from '../src/core/question-drafts.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { answerGoing, answersOf, letAnswerGo, useWithLeftAnswers } from '../src/renderer/kept-answers.js';
import { questionBridge, type QuestionPreload, type QuestionProtocol, type QuestionView } from '../src/renderer/question-bridge.js';
import { DeckOnDashboard } from './helpers/deck-on-dashboard.js';
import { clearField, pressOn, typeKeys } from './helpers/typing.js';

/*
 * NOTHING THE PERSON TYPES IN A QUESTION IS EVER LOST (Tynn #1250; the owner, 2026-12-23: "I was just typing in the FTQ and
 * the agent updated the question and I lost everything I was typing"). The question window is its real page
 * (renderer/question-main.tsx) over a stand-in preload; the Deck is the real Dashboard; the phone is its real shell. Each
 * types key by key while an update, or the question's end, arrives, and reads the text AND the cursor's place.
 */
registerAppIcons();
const one = (header: string, question: string, labels: string[]) => ({ header, question, options: labels.map((label) => ({ label })) });
const V0 = [one('Engine', 'Which engine for the build?', ['Postgres', 'SQLite'])];
const V1 = [one('Engine', 'Which engine for the build and the tests?', ['Postgres', 'MySQL'])];
const q = (id: string, questions: ReturnType<typeof one>[], over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'agent_kai', agentName: 'kai', workspaceId: 'ws_1', workspaceName: 'orbit-api', title: questions[0]!.header, blocking: true, priority: 'normal', at: 10,
    answer: { kind: 'form', fields: questions.length, questions }, forwardedFrom: null, ...over,
} as DeckItem);
const view = (queue: DeckItem[], shown = queue[0]!, drafts: Record<string, QuestionDraft> = {}): QuestionView => ({ item: shown, waiting: queue.length - 1, queue, parked: [], drafts });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    host = document.createElement('div'); host.id = 'root'; document.body.appendChild(host);
    if (typeof URL.createObjectURL !== 'function') Object.assign(URL, { createObjectURL: () => 'blob:thumb', revokeObjectURL: () => {} });
});
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ''; vi.resetModules(); for (const id of ['q_1', 'q_2']) letAnswerGo(id); answersOf(''); });

const note = (i = 0) => document.querySelector<HTMLTextAreaElement>(`[data-question-note="${i}"]`)!;
const asked = () => document.querySelector('[data-question-text="0"]')?.textContent ?? '';
const option = (label: string) => document.querySelector(`[data-question-option="${label}"]`);
const picked = () => [...document.querySelectorAll('[data-question-option][aria-pressed="true"]')].map((o) => o.getAttribute('data-question-option'));
const act$ = (name: string) => document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
const flush = async () => { for (let k = 0; k < 6; k++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** Clicks into the note, types, and leaves the cursor inside what was typed: between "the" and "one". */
function beginTyping(): HTMLTextAreaElement {
    const field = note();
    act(() => field.focus());
    typeKeys(field, 'use the one');
    field.setSelectionRange(8, 8);
    return field;
}
/** The cursor is where the person left it, in the same field, and the next keys land there. */
function goesOnTyping(field: HTMLTextAreaElement): void {
    expect(note()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([8, 8]);
    typeKeys(field, 'fast ');
    expect(note().value).toBe('use the fast one');
}

/** Emptied, the question is still there with the cursor in it, and what is typed next is kept. */
function writesAnew(field: HTMLTextAreaElement): void {
    expect(document.querySelector('[data-question-left]')).not.toBeNull();
    expect(note()).toBe(field);
    expect(document.activeElement).toBe(field);
    typeKeys(field, 'no, the other');
    expect(note().value).toBe('no, the other');
}

/** happy-dom lays nothing out: its row of tabs is 0 wide and holds one tab, the rest behind "+N". Here it has a window's width. */
function roomForTabs(): void {
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });
    onTestFinished(() => { if (was) Object.defineProperty(HTMLElement.prototype, 'clientWidth', was); else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });
}

/** The question window's own page. `show` is main's push. */
async function page(first: QuestionView) {
    let push: (v: QuestionView) => void = () => {};
    const drafted: Array<{ id: string; draft: QuestionDraft }> = [];
    const done: string[] = [];
    const remote = vi.fn(async () => ({ ok: true }));
    const preload: QuestionPreload = {
        current: async () => first, later: async () => {}, onShow: (listener) => { push = listener; return () => {}; },
        draft: async (id, draft) => { drafted.push({ id, draft }); }, done: async (id) => { done.push(id); }, remote,
    };
    Object.assign(window, { genieQuestion: preload, genieLocalProtocol: { send: () => {}, onFrame: () => () => {} } });
    await act(async () => { await import('../src/renderer/question-main.js'); });
    await flush();
    return { show: (v: QuestionView) => act(() => push(v)), drafted, done, remote };
}

describe('the question window, while its agent updates the question', () => {
    it('typing goes on where it was: the version begun on stays, the window says the agent changed it', async () => {
        const w = await page(view([q('q_1', V0)]));
        const field = beginTyping();
        w.show(view([q('q_1', V1, { revision: 1 })]));
        goesOnTyping(field);
        expect(asked()).toContain('Which engine for the build?');
        expect(document.querySelector('[data-question-changed]')?.textContent).toMatch(/^kai changed this question\./);
        // Again, and again: still not a character.
        w.show(view([q('q_1', [one('Engine', 'Third wording?', ['A', 'B'])], { revision: 2 })]));
        expect(note().value).toBe('use the fast one');
        expect(document.activeElement).toBe(field);
    });

    it('the new version is one press away: the note goes along, a pick still offered stays picked', async () => {
        const w = await page(view([q('q_1', V0)]));
        pressOn(option('Postgres'));
        beginTyping();
        w.show(view([q('q_1', V1, { revision: 1 })]));
        pressOn(act$('question-show-new'));
        expect(asked()).toContain('Which engine for the build and the tests?');
        expect(note().value).toBe('use the one');
        expect(picked()).toEqual(['Postgres']);
        expect(document.querySelector('[data-question-changed]')).toBeNull();
        expect(document.querySelector('[data-question-picks-gone]')).toBeNull();
    });

    it('a pick the new version does not offer is named, and not picked', async () => {
        const w = await page(view([q('q_1', V0)]));
        pressOn(option('SQLite'));
        w.show(view([q('q_1', V1, { revision: 1 })]));
        expect(picked()).toEqual(['SQLite']);
        pressOn(act$('question-show-new'));
        expect(picked()).toEqual([]);
        expect(document.querySelector('[data-question-picks-gone]')?.textContent).toContain('“SQLite” (Engine)');
    });

    it('a note under a question the update took out is still there to read', async () => {
        const w = await page(view([q('q_1', [...V0, one('Region', 'Which region?', ['East', 'West'])])]));
        act(() => note(1).focus());
        typeKeys(note(1), 'east, near the users');
        w.show(view([q('q_1', V1, { revision: 1 })]));
        pressOn(act$('question-show-new'));
        expect(document.querySelector('[data-question-parts-left]')?.textContent).toMatch(/Region.*east, near the users/);
    });

    it('an answer to the version begun on is sent as that version', async () => {
        const w = await page(view([q('remote:7:q_1', V0)]));
        pressOn(option('SQLite'));
        w.show(view([q('remote:7:q_1', V1, { revision: 1 })]));
        act(() => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        await flush();
        expect(w.remote).toHaveBeenCalledWith({ kind: 'answer', id: 'remote:7:q_1', selections: [['SQLite']], notes: [''], revision: 0 });
        expect(w.done).toEqual(['remote:7:q_1']);
    });

    it('nothing written yet: the new wording shows at once, and a cursor already in the note stays in it', async () => {
        const w = await page(view([q('q_1', V0)]));
        const field = note();
        act(() => field.focus());
        w.show(view([q('q_1', V1, { revision: 1 })]));
        expect(asked()).toContain('Which engine for the build and the tests?');
        expect(document.querySelector('[data-question-changed]')).toBeNull();
        typeKeys(field, 'ab');
        expect(note().value).toBe('ab');
    });

    it('a note cleared to write it again does not let the update in', async () => {
        const w = await page(view([q('q_1', V0)]));
        const field = beginTyping();
        w.show(view([q('q_1', V1, { revision: 1 })]));
        act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })); });
        expect(asked()).toContain('Which engine for the build?');
        typeKeys(field, 'no');
        expect(note().value).toBe('no');
    });

    it('a pasted image stays through an update and through looking at another question; main hears of it once', async () => {
        const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
        const other = q('q_2', V0, { at: 20 });
        roomForTabs();
        const w = await page(view([q('q_1', V0), other]));
        const e = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'clipboardData', { value: { files: [new File([PNG], 'shot.png', { type: 'image/png' })], items: [] } });
        act(() => { note().dispatchEvent(e); });
        await flush();
        const thumbs = () => document.querySelectorAll('[data-question-note-image]').length;
        expect(thumbs()).toBe(1);
        w.show(view([q('q_1', V1, { revision: 1 }), other]));
        expect(thumbs()).toBe(1);
        pressOn(document.querySelector('[data-question-queue-item="q_2"]'));
        expect(thumbs()).toBe(0);
        pressOn(document.querySelector('[data-question-queue-item="q_1"]'));
        expect(thumbs()).toBe(1);
        act(() => note().focus());
        typeKeys(note(), 'see it');
        expect(w.drafted.filter((d) => d.draft.images !== undefined)).toHaveLength(1);
    });
});

describe('the question window, when the question goes while the person is writing in it', () => {
    const next = q('q_2', V0, { at: 20, agentName: 'wren', title: 'Next' });

    it('withdrawn mid-word: the text, the field and the cursor stay, though another question waits; it can be copied', async () => {
        const w = await page(view([q('q_1', V0), next]));
        const field = beginTyping();
        w.show(view([next]));
        goesOnTyping(field);
        expect(document.querySelector('[data-question-left]')?.textContent).toMatch(/no longer asked/);
        expect(act$('deck-submit')).toBeNull();
        const written: string[] = [];
        Object.assign(window, { genieClipboard: { write: async (text: string) => { written.push(text); return true; } } });
        pressOn(act$('question-copy'));
        await flush();
        expect(written).toHaveLength(1);
        expect(written[0]).toContain('Note: use the fast one');
        expect(written[0]).toContain('Which engine for the build?');
    });

    it('it stays until the person closes it; then the next is shown and main lets it go', async () => {
        const w = await page(view([q('q_1', V0), next]));
        beginTyping();
        w.show(view([next]));
        w.show(view([next]));
        expect(note().value).toBe('use the one');
        pressOn(act$('question-let-go'));
        expect(document.querySelector('[data-question-window]')?.getAttribute('data-question-window')).toBe('q_2');
        expect(note().value).toBe('');
        expect(w.done).toEqual(['q_1']);
    });

    it('emptied to write it anew, it stays too: the field, the cursor and the next words', async () => {
        const w = await page(view([q('q_1', V0), next]));
        const field = beginTyping();
        w.show(view([next]));
        clearField(field);
        writesAnew(field);
        clearField(field);
        // Main says its queue again while there is nothing in it.
        w.show(view([next]));
        writesAnew(field);
        pressOn(act$('question-let-go'));
        expect(document.querySelector('[data-question-window]')?.getAttribute('data-question-window')).toBe('q_2');
    });

    it('another machine’s may only be disconnected: it says so', async () => {
        const w = await page(view([q('remote:7:q_1', V0), next]));
        beginTyping();
        w.show(view([next]));
        expect(document.querySelector('[data-question-left]')?.textContent).toMatch(/or its machine is not connected/);
        expect(act$('question-tell')).toBeNull();
    });

    it('CONTROL: with nothing written it leaves, and the next is shown', async () => {
        const w = await page(view([q('q_1', V0), next]));
        w.show(view([next]));
        expect(document.querySelector('[data-question-window]')?.getAttribute('data-question-window')).toBe('q_2');
    });
});

describe('the page’s bridge', () => {
    const over = () => {
        const acts: unknown[] = [];
        const protocol = { ready: Promise.resolve({ ok: true as const }), bridge: { features: { act: async (a: unknown) => { acts.push(a); return {}; } } }, close: () => {} } as unknown as QuestionProtocol;
        const preload = { current: async () => view([q('q_1', V1, { revision: 1 })]), later: async () => {}, onShow: () => () => {}, remote: async () => ({ ok: true }) } as QuestionPreload;
        return { acts, bridge: questionBridge(preload, () => protocol, { idleMs: 0 }) };
    };
    it('an answer to an older version names it; one to the current version names that', async () => {
        const { acts, bridge } = over();
        await bridge.current();
        await bridge.answer([['SQLite']], [''], 'q_1', undefined, 0);
        await bridge.answer([['MySQL']], [''], 'q_1');
        expect(acts).toMatchObject([{ kind: 'deck.answerForm', item: { id: 'q_1', revision: 0 } }, { kind: 'deck.answerForm', item: { id: 'q_1', revision: 1 } }]);
    });
    it('what was written goes to the agent as the person’s message', async () => {
        const { acts, bridge } = over();
        expect(await bridge.tell('agent_kai', 'use the fast one')).toEqual({ ok: true });
        expect(acts).toEqual([{ kind: 'inbox.send', to: 'agent_kai', text: 'use the fast one' }]);
    });
});

const QUIET = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as SignalState;
const told: Array<{ to: string | null; text: string }> = [];
const answered: Array<{ revision: number | undefined; selections: string[][]; notes: string[] }> = [];
/** The Dashboard as the Shell feeds it: the host's items, and what left while the person was writing. */
function Deck({ items }: { items: DeckItem[] }) {
    const all = useWithLeftAnswers(items) ?? [];
    return <DeckOnDashboard items={all} signals={QUIET} answering={null} onAnswer={() => {}} onOpenItem={() => {}} onDismiss={() => {}}
        onTell={(item, text) => { told.push({ to: item.agentId, text }); }} onAnswerForm={(item, selections, notes) => { answered.push({ revision: item.revision, selections, notes }); }} />;
}
function Phone({ items }: { items: DeckItem[] }) {
    return <MobileShell host="desk" locked={false} refusal={null} items={useWithLeftAnswers(items)} answering={null} onAnswer={() => {}} onAnswerForm={() => {}} onDisconnect={() => {}} />;
}
function draw(node: ReactNode): void { act(() => { root ??= createRoot(host); root.render(node); }); }

for (const [where, Surface] of [['the Deck', Deck], ['the phone', Phone]] as const) {
    describe(`${where}: the same rules`, () => {
        it('typing goes on where it was while the agent updates the question; the new version takes the note along', () => {
            draw(<Surface items={[q('q_1', V0)]} />);
            const field = beginTyping();
            draw(<Surface items={[q('q_1', V1, { revision: 1 })]} />);
            goesOnTyping(field);
            expect(asked()).toContain('Which engine for the build?');
            pressOn(act$('question-show-new'));
            expect(asked()).toContain('Which engine for the build and the tests?');
            expect(note().value).toBe('use the fast one');
        });

        it('withdrawn while typing: the text and the cursor stay, until the person closes it', () => {
            draw(<Surface items={[q('q_1', V0)]} />);
            const field = beginTyping();
            draw(<Surface items={[]} />);
            goesOnTyping(field);
            expect(document.querySelector('[data-question-left]')).not.toBeNull();
            pressOn(act$('question-let-go'));
            expect(document.querySelector('[data-question-note]')).toBeNull();
        });

        it('withdrawn, then emptied to write it anew: it stays until the person closes it', () => {
            draw(<Surface items={[q('q_1', V0)]} />);
            const field = beginTyping();
            draw(<Surface items={[]} />);
            clearField(field);
            // Nothing to copy or send until there is something in it.
            expect([act$('question-copy')!.disabled, act$('question-tell')?.disabled ?? true]).toEqual([true, true]);
            writesAnew(field);
            expect(act$('question-copy')!.disabled).toBe(false);
            clearField(field);
            draw(<Surface items={[]} />);
            writesAnew(field);
            clearField(field);
            pressOn(act$('question-let-go'));
            expect(document.querySelector('[data-question-note]')).toBeNull();
        });

        it('emptied, it no longer says that what was written is still here; written in again, it does (Tynn #1266)', () => {
            const says = () => document.querySelector('[data-question-left]')?.textContent ?? '';
            draw(<Surface items={[q('q_1', V0)]} />);
            const field = beginTyping();
            draw(<Surface items={[]} />);
            expect(says()).toMatch(/no longer asked.*What you wrote is still here\.$/);
            clearField(field);
            expect(says()).toMatch(/no longer asked.*It stays until you close it\.$/);
            expect(says()).not.toContain('What you wrote');
            // Each keeps the room of the other, unseen and unread: the field under it stays where it is when one gives way to the other.
            const room = () => document.querySelector('[data-question-left]')?.getAttribute('data-room') ?? '';
            expect(room()).toMatch(/^This question is no longer asked.*What you wrote is still here[.]$/);
            // In the page's own text it is not there at all: only drawn, and unseen.
            const said = document.querySelector('[data-question-left]')!;
            expect([said.textContent, said.className.includes('before:invisible'), said.querySelector('[tabindex], a, button')]).toEqual([says(), true, null]);
            expect(document.body.textContent).not.toContain('What you wrote is still here');
            typeKeys(field, 'n');
            expect(room()).toMatch(/^This question is no longer asked.*It stays until you close it[.]$/);
            expect(says()).toMatch(/What you wrote is still here\.$/);
            // A pick is something of theirs too, with the note empty.
            clearField(field);
            pressOn(option('SQLite'));
            expect(says()).toMatch(/What you wrote is still here\.$/);
        });

        it('withdrawn, then the only pick taken back: it stays until the person closes it', () => {
            draw(<Surface items={[q('q_1', V0)]} />);
            pressOn(option('SQLite'));
            draw(<Surface items={[]} />);
            pressOn(option('SQLite'));
            expect(picked()).toEqual([]);
            pressOn(option('Postgres'));
            expect(picked()).toEqual(['Postgres']);
            expect(document.querySelector('[data-question-left]')).not.toBeNull();
        });

        it('CONTROL: withdrawn with nothing written in it, it goes', () => {
            draw(<Surface items={[q('q_1', V0)]} />);
            const field = beginTyping();
            clearField(field);
            draw(<Surface items={[]} />);
            expect(document.querySelector('[data-question-note]')).toBeNull();
        });
    });
}

describe('the Deck, more', () => {
    beforeEach(() => { told.length = 0; answered.length = 0; });

    it('a row that moves in the list keeps the cursor in its note', () => {
        const other = q('q_2', V0, { at: 20 });
        draw(<Deck items={[q('q_1', V0), other]} />);
        const field = beginTyping();
        // Its agent updates it and lowers its priority: the row goes under the other one.
        draw(<Deck items={[other, q('q_1', V1, { revision: 1, priority: 'low' })]} />);
        const mine = document.querySelector<HTMLTextAreaElement>('[data-deck-item="q_1"] [data-question-note="0"]')!;
        expect(mine).toBe(field);
        expect(document.activeElement).toBe(field);
        expect(field.selectionStart).toBe(8);
        expect(field.value).toBe('use the one');
    });

    it('its agent was removed: the form being written in stays open when it is emptied', () => {
        draw(<Deck items={[q('q_1', V0)]} />);
        const field = beginTyping();
        draw(<Deck items={[q('q_1', V0, { stale: 'agent-gone' })]} />);
        clearField(field);
        expect(note()).toBe(field);
        expect(document.activeElement).toBe(field);
        typeKeys(field, 'no, the other');
        expect(note().value).toBe('no, the other');
    });

    it('left with something written, it can be sent to its agent as a message; the words are what was typed', () => {
        draw(<Deck items={[q('q_1', V0)]} />);
        beginTyping();
        draw(<Deck items={[]} />);
        pressOn(act$('question-tell'));
        expect(told).toHaveLength(1);
        expect(told[0]!.to).toBe('agent_kai');
        expect(told[0]!.text).toContain('Note: use the one');
    });

    it('an answer to the version begun on names that version', () => {
        draw(<Deck items={[q('q_1', V0, { revision: 3 })]} />);
        pressOn(option('SQLite'));
        draw(<Deck items={[q('q_1', V1, { revision: 4 })]} />);
        act(() => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(answered).toEqual([{ revision: 3, selections: [['SQLite']], notes: [''] }]);
    });

    it('gone to another page and back: the text is there', () => {
        draw(<Deck items={[q('q_1', V0)]} />);
        beginTyping();
        draw(<p>another page</p>);
        draw(<Deck items={[q('q_1', V0)]} />);
        expect(note().value).toBe('use the one');
    });

    it('the person’s own answer is no loss: while it is sent and once it is, nothing says the question is gone; refused, the text is back', () => {
        draw(<Deck items={[q('q_1', V0)]} />);
        beginTyping();
        let went: (sent: boolean) => void = () => {};
        act(() => { went = answerGoing('q_1'); });
        draw(<Deck items={[]} />);
        expect(document.querySelector('[data-question-left]')).toBeNull();
        act(() => went(false));
        expect(document.querySelector('[data-question-left]')).not.toBeNull();
        expect(note().value).toBe('use the one');
        act(() => { went = answerGoing('q_1'); });
        act(() => went(true));
        expect(document.querySelector('[data-question-left]')).toBeNull();
    });

    it('another host’s questions never make this one’s look gone', () => {
        draw(<Deck items={[q('q_1', V0)]} />);
        beginTyping();
        act(() => answersOf('another-host'));
        draw(<Deck items={[]} />);
        expect(document.querySelector('[data-question-left]')).toBeNull();
        act(() => answersOf(''));
        draw(<Deck items={[q('q_1', V0)]} />);
        expect(note().value).toBe('use the one');
    });
});
