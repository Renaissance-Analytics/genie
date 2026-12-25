import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatQueuedActions, ChatQueuedNote } from '../src/renderer/components/ChatFlyout.js';
import { Onboarding } from '../src/renderer/components/Onboarding.js';

/**
 * WORDS AND BUTTONS IN A NARROW COLUMN (Tynn #1306). At 1024 px with the chat open a queued message's buttons read "Withdra/w"
 * and "Edi/t", and the first run's "Pick a folder to work in" stood one word to a line beside its two buttons. The drawn
 * lines are measured in the real app (scripts/narrow-words-cdp.mjs).
 */
const classOf = (html: string, tag: RegExp): string[] => (html.match(tag)?.[0].match(/class="([^"]*)"/)?.[1] ?? '').split(' ');

describe('a queued message', () => {
    const actions = (withdrawn: boolean) => renderToStaticMarkup(<ChatQueuedActions id="m1" busy={false} withdrawn={withdrawn} onAction={() => {}} />);

    it('Withdraw and Edit never break inside a word, and do not give way to the words beside them', () => {
        for (const [html, tag] of [[actions(false), /<button[^>]*withdraw-queued[^>]*>/], [actions(false), /<button[^>]*edit-queued[^>]*>/], [actions(true), /<button[^>]*edit-queued[^>]*>/]] as const) {
            expect(classOf(html, tag)).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
        }
    });

    it('CONTROL: why it waits still goes to a second line', () => {
        const html = renderToStaticMarkup(<ChatQueuedNote id="m1" agentName="atlas" silentSince={null} now={1_000} actions={null} />);
        expect(html).toContain('<span>Queued · waiting for the current turn to end</span>');
    });
});

describe('the first run', () => {
    const state = { workspaces: 0, agents: 0, providers: [], githubConnected: false, tynnSignedIn: true };
    const step = () => { const html = renderToStaticMarkup(<Onboarding state={state} onAddWorkspace={() => {}} onAddWorkspaceFromGit={() => {}} onAddWorkspaceFromTynn={() => {}} onAddAgent={() => {}} onNavigate={() => {}} />); return html.match(/<li[^>]*data-step="pick-folder"[\s\S]*?<\/li>/)![0]; };

    it('what the step asks keeps 10 rem; its buttons go under it together where that leaves them no room', () => {
        const html = step();
        expect(classOf(html, /<li[^>]*>/)).toContain('flex-wrap');
        expect(html).toMatch(/<span class="min-w-0 flex-1 basis-40 text-sm">Pick a folder to work in<\/span><span class="ml-auto flex max-w-full flex-wrap [^"]*">(?:<button[\s\S]*?<\/button>){3}<\/span><\/li>/);
    });

    it('its buttons say their words on one line', () => {
        const buttons = step().match(/<button[^>]*>/g)!;
        expect(buttons.length).toBe(3);
        for (const button of buttons) expect(classOf(button, /<button[^>]*>/)).toContain('whitespace-nowrap');
    });
});
