import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import type { Theme } from '../src/core/workspace-color.js';
import { AGENT_STATUS_COLOR } from '../src/renderer/agent-status-color.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { DeckOnDashboard } from './helpers/deck-on-dashboard.js';
import { markupRoot } from './helpers/markup-text.js';
import { backOf, reads, type Layer } from './helpers/painted-contrast.js';

/**
 * A TEXT ON A TINT IS READ WITHOUT EFFORT, IN BOTH THEMES (Tynn #1379): 4.5 to 1 at least (WCAG 1.4.3), wherever it stands and
 * with the mouse on it. The Dashboard's badges stand on a row tinted in its agent's status; "Agent from …" on the chat's header.
 */
const ENOUGH = 4.5;
const THEMES: Theme[] = ['light', 'dark'];

const item = (id: string, source: DeckItem['source'], answer: DeckItem['answer']): DeckItem => ({ id, source, agentId: 'kai', agentName: 'kai', workspaceId: 'ws', title: 'Which one first?', blocking: true, priority: 'normal', at: 1, answer, forwardedFrom: null });
const ITEMS = [
    item('a_1', 'agent-question', { kind: 'inline', options: [] }),
    item('q_1', 'agent-question', { kind: 'form', fields: 1, questions: [{ question: 'Which one first?', header: 'Order', options: [{ label: 'North' }, { label: 'South' }], multiSelect: false }] }),
    item('m_1', 'unread-dm', { kind: 'inline', options: [] }),
];
const board = markupRoot(renderToStaticMarkup(<DeckOnDashboard items={ITEMS} signals={{ flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false }} answering={null} onAnswer={() => {}} onOpenItem={() => {}} />));
const found = (root: HTMLElement, selector: string): Element => { const el = root.querySelector(selector); if (!el) throw new Error(`not there: ${selector}`); return el; };

describe('the Dashboard’s badges', () => {
    const row = found(board, '[data-agent="kai"]');
    for (const theme of THEMES) {
        it.each(['approval', 'question', 'mail'])(`%s reads well on every row, ${theme}`, (kind) => {
            const badge = found(board, `[data-waiting-badge="${kind}"]`), poor: string[] = [];
            for (const [state, status] of Object.entries(AGENT_STATUS_COLOR)) {
                const places: [string, Layer, boolean][] = [
                    ['at rest', backOf(row, theme, { status }), false],
                    ['the mouse on the row', backOf(row, theme, { status, hover: true }), false],
                    ['the mouse on it', backOf(row, theme, { status, hover: true }), true],
                ];
                for (const [where, under, hover] of places) {
                    const at = reads(badge, theme, 'var(--bg-0)', [under], hover);
                    if (at < ENOUGH) poor.push(`${state}, ${where}: ${at.toFixed(2)}`);
                }
            }
            // The row the arrow keys are on.
            const focused = reads(badge, theme, 'var(--bg-2)', []);
            if (focused < ENOUGH) poor.push(`the row in focus: ${focused.toFixed(2)}`);
            expect(poor).toEqual([]);
        });
    }
});

const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: { text: 'Idle', tone: 'muted' }, messages: [] };
const chat = (t: ChatThread, open = true) => markupRoot(renderToStaticMarkup(<ChatFlyout thread={t} scope={{ kind: 'elsewhere', workspace: 'Harbour', workspaceId: 'harbour' }} {...(open ? { onOpenWorkspace: () => {} } : {})} onSend={() => {}} onClose={() => {}} />));

describe('"Agent from …" in the chat’s header', () => {
    for (const theme of THEMES) {
        it.each([['a button', true, 'BUTTON'], ['only words', false, 'SPAN']] as const)(`%s: reads well, ${theme}`, (_name, open, tag) => {
            const chip = found(chat(thread, open), '[data-chat-scope="elsewhere"]');
            expect([chip.tagName, chip.textContent]).toEqual([tag, 'Agent from Harbour']);
            for (const hover of [false, true]) expect(reads(chip, theme, 'var(--surface)', [], hover)).toBeGreaterThanOrEqual(ENOUGH);
        });
    }
});

describe('what the reckoning sees', () => {
    const one = (html: string) => markupRoot(html).firstElementChild!;
    it('black on white is 21, and a text in its own tint’s colour is pale in the light theme and not in the dark one', () => {
        expect(reads(one('<span class="text-[var(--zinc-950)] bg-[var(--bg-0)]">a</span>'), 'light', 'var(--bg-0)', [])).toBeGreaterThan(19);
        const own = one('<span class="text-[var(--warning)] bg-[var(--warning)]/10">a</span>');
        expect(reads(own, 'light', 'var(--bg-0)', [])).toBeLessThan(2.2);
        expect(reads(own, 'dark', 'var(--bg-0)', [])).toBeGreaterThan(7);
    });
    it('a Button that names nothing for the dark theme stands in Fancy’s grey there', () => {
        const b = one('<button class="text-[var(--warning)] bg-[var(--warning)]/10">a</button>');
        expect(backOf(b, 'dark')).toEqual({ colour: 'var(--zinc-800)', share: 1 });
        expect(backOf(b, 'light')).toEqual({ colour: 'var(--warning)', share: 0.1 });
    });
    it('Fancy’s own hover colour, which a Button has where it names none', () => {
        const badge = found(board, '[data-waiting-badge="approval"]');
        expect(backOf(badge, 'light', { hover: true })).toEqual({ colour: 'var(--zinc-50)', share: 1 });
        expect(backOf(badge, 'light')).toEqual({ colour: 'var(--warning)', share: 0.1 });
    });
    it('the mouse on it, and the row’s tint under it, are counted', () => {
        const b = one('<button class="text-[var(--accent)] bg-[var(--accent)]/10 dark:text-[var(--accent)] dark:bg-[var(--accent)]/10 dark:hover:bg-[var(--accent)]/20">a</button>');
        const rest = reads(b, 'dark', 'var(--bg-0)', []);
        expect(reads(b, 'dark', 'var(--bg-0)', [], true)).toBeLessThan(rest);
        expect(reads(b, 'dark', 'var(--bg-0)', [{ colour: 'var(--sky-400)', share: 0.15 }])).toBeLessThan(rest);
    });
});

describe('the chat’s context line', () => {
    for (const theme of THEMES) {
        it.each([
            ['moving', { movesTo: 'Account 2' }], ['restarting', { restarting: true as const }], ['staying', { stays: 'its folder could not be used' }],
        ])(`the account of one %s reads well, ${theme}`, (_name, how) => {
            const account = found(chat({ ...thread, account: { label: 'Account 1', ...how } }), '[data-chat-account]');
            // CONTROL: it is the warning, not the grey of an account that just is.
            expect(account.className).not.toContain('text-[var(--fg-3)]');
            expect(reads(account, theme, 'var(--bg-1)', [])).toBeGreaterThanOrEqual(ENOUGH);
        });
    }
    const why = 'The provider refused this request, and it said why at some length, so this goes on for several lines.';
    it('the account stands on the first line of a long text, not halfway down it', () => {
        const account = found(chat({ ...thread, context: { text: why, tone: 'bad' }, account: { label: 'Account 1' } }), '[data-chat-account]');
        const line = account.parentElement!;
        expect([...line.classList]).toEqual(expect.arrayContaining(['flex', 'min-w-0', 'items-baseline']));
        expect(line.textContent).toBe(`${why}· on Account 1`);
        // The line's button, if there is one, keeps its place beside both.
        expect(line.parentElement!.hasAttribute('data-chat-context')).toBe(true);
    });
});
