import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ArtBoardView } from '../src/renderer/components/ArtBoardPanel.js';
import { control } from './helpers/control-markup.js';

/** TYNN #1308: a board whose list cannot be read is not shown as an empty one, and can be read again. */
const WHY = 'The ArtBoard’s list .artboard/index.json could not be read because another program is using it. Genie left it as it is.';
const view = (props: Partial<Parameters<typeof ArtBoardView>[0]> = {}) => renderToStaticMarkup(<ArtBoardView posts={[]} error={WHY} onReview={() => {}} onRetry={() => {}} {...props} />);

describe('a board that could not be read', () => {
    it('says why and offers to read it again; it does not say that nothing was posted', () => {
        const html = view();
        expect(html).toContain('index.json could not be read because another program is using it');
        expect(html).not.toContain('Nothing on the board yet');
        expect(control(html, 'data-action="artboard-retry"')).toMatchObject({ tag: 'button', fancy: true, text: 'Try again' });
    });

    it('a file name longer than a narrow board is wide goes on in the next line', () => {
        expect(view()).toMatch(/<p data-artboard-error=""[^>]* class="[^"]* break-words /);
    });

    it('shows that it is being read again, and takes no second press meanwhile', () => {
        const again = control(view({ busy: '*read*' }), 'data-action="artboard-retry"')!;
        expect(again.text).toContain('Reading');
        expect(again.open).toMatch(/\sdisabled(=""|\s|>)/);
    });

    it('CONTROL: an empty board says that it is empty and has no such button', () => {
        const html = view({ error: null });
        expect(html).toContain('Nothing on the board yet');
        expect(html).not.toContain('artboard-retry');
    });
});
