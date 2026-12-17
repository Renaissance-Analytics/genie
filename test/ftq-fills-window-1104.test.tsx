import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { QuestionApp } from '../src/renderer/components/QuestionApp.js';
import { QuestionForm } from '../src/renderer/components/QuestionForm.js';
import { OptionVisual, QuestionVisualsContext } from '../src/renderer/components/QuestionVisuals.js';
import type { DisplayPost } from '../src/core/artboard.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * THE QUESTION'S CONTENT GROWS WITH ITS WINDOW (Tynn #1104; the owner, releases ago: "make sure that FTQ windows can be
 * maximized, not just image previews in it"). The form was a 72ch column, and 160ch only when Genie's own Maximize was on:
 * a window resized by hand, or maximized by the OS, kept a narrow box floating in it. In the question window the form,
 * and with it the question text, the options, the visuals gallery and the notes box, is as wide as the window, at any
 * size, maximized or not. The real window is measured at small, default, resized and maximized sizes by
 * scripts/question-window-fills-cdp.mjs.
 */
registerAppIcons();

const item = {
    id: 'q1', source: 'agent-question', agentId: 'agent_q1', agentName: 'meridian', workspaceId: 'ws_1', workspaceName: 'orbit-api', title: 'Builds page', blocking: true, priority: 'normal', at: 1,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Layout', question: 'Which layout should the builds page use?', options: [{ label: 'Cards' }, { label: 'Table' }] }] },
    forwardedFrom: null,
} as unknown as DeckItem;
const formTag = (html: string) => /<form[^>]*data-deck-form="q1"[^>]*>/.exec(html)?.[0] ?? '';
const classes = (tag: string) => (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/);
const app = (maximized: boolean) => renderToStaticMarkup(<QuestionApp view={{ item, waiting: 0 }} sending={false} refusal={null} onAnswer={() => {}} onLater={() => {}} onDismiss={() => {}} now={10} maximized={maximized} onMaximize={() => {}} />);

describe('in the question window the form is as wide as the window (Tynn #1104)', () => {
    it('not maximized (a window resized by hand, or by the OS): full width, no column cap', () => {
        const c = classes(formTag(app(false)));
        expect(c).toContain('w-full');
        expect(c.filter((x) => x.startsWith('max-w-'))).toEqual([]);
    });

    it('maximized: the same, full width', () => {
        const c = classes(formTag(app(true)));
        expect(c).toContain('w-full');
        expect(c.filter((x) => x.startsWith('max-w-'))).toEqual([]);
    });

    it('the window never scrolls sideways: its body hides horizontal overflow and its content may shrink', () => {
        const html = app(false);
        const main = /<main[^>]*data-question-scroll=""[^>]*>/.exec(html)?.[0] ?? '';
        expect(classes(main)).toEqual(expect.arrayContaining(['overflow-x-hidden', 'min-w-0']));
        expect(classes(formTag(html))).toContain('min-w-0');
    });

    it('CONTROL: the Deck keeps its reading column (72ch; 160ch when its overlay is full)', () => {
        const deck = (wide: boolean) => classes(formTag(renderToStaticMarkup(<QuestionForm item={item} answering={null} onSubmit={() => {}} wide={wide} />)));
        expect(deck(false)).toContain('max-w-[72ch]');
        expect(deck(true)).toContain('max-w-[160ch]');
    });
});

describe('an option\'s preview grows with its frame (Tynn #1104 review: the Table and Timeline shots stayed ~410 px in a 1400 px card)', () => {
    const post: DisplayPost = { id: 'p1', title: 'Builds as a table', kind: 'image', createdAt: 'x', askVerdict: false, src: 'data:image/png;base64,iVBORw0KGgo=' };
    const html = renderToStaticMarkup(
        <QuestionVisualsContext.Provider value={new Map([['p1', post]])}>
            <OptionVisual visual={{ postId: 'p1', title: 'Builds as a table', kind: 'image' } as never} />
        </QuestionVisualsContext.Provider>,
    );
    const frame = classes(/<span[^>]*data-option-visual="p1"[^>]*>/.exec(html)?.[0] ?? '');
    const img = classes(/<img[^>]*>/.exec(html)?.[0] ?? '');

    it('the frame is the card\'s width at a picture\'s ratio, not a fixed strip; capped at 45% of the window\'s height', () => {
        expect(frame).toContain('w-full');
        expect(frame.filter((c) => /^h-\d/.test(c))).toEqual([]);
        expect(frame.some((c) => c.startsWith('aspect-'))).toBe(true);
        expect(frame).toContain('max-h-[45vh]');
    });

    it('the picture fills its frame at its own ratio: whole, never cut', () => {
        expect(img).toEqual(expect.arrayContaining(['h-full', 'w-full', 'object-contain']));
    });
});
