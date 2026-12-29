import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatActivityLine } from '../src/renderer/components/ChatActivityLine.js';
import { ChatMessages } from '../src/renderer/components/ChatFlyout.js';
import { NO_REFS } from '../src/core/chat-markup.js';
import type { ChatMessage } from '../src/core/chat-view.js';

/** THE END OF THE CHAT (Tynn #1549): its line has its room with and without words, so nothing above it moves. */
describe('the line at the end of the chat', () => {
    const drawn = (activity: Parameters<typeof ChatActivityLine>[0]['activity']) => renderToStaticMarkup(<ChatActivityLine activity={activity} />);
    const room = (html: string) => /class="([^"]*)"/.exec(html)![1];

    it('keeps the same room when it comes and goes', () => {
        expect(room(drawn(null))).toBe(room(drawn({ words: 'Working', since: null })));
        expect(room(drawn(null))).toContain('h-5');
        expect(drawn(null)).not.toContain('animate-spin');
    });

    it('moves, says what it is, and for how long', () => {
        const html = drawn({ words: 'Switching to Work', since: Date.now() - 65_000 });
        expect(html).toContain('animate-spin');
        expect(html).toContain('Switching to Work');
        expect(html).toMatch(/data-chat-elapsed[^>]*>1:0[5-7]</);
    });
});

it('a compaction that runs moves and counts in its own line, and stands still when it is done', () => {
    const line = (m: Partial<ChatMessage>) => renderToStaticMarkup(<ChatMessages messages={[{ id: 'c', who: 'system', from: '', text: 'Compacting the conversation', delivered: true, at: 1, ...m }]} thread={null} refs={NO_REFS} mailOnly={false} />);
    const runs = line({ runsSince: Date.now() - 9_000 });
    expect(runs).toContain('animate-spin');
    expect(runs).toMatch(/data-chat-elapsed[^>]*>0:(09|10|11)</);
    expect(line({ text: 'Compacted the context' })).not.toMatch(/animate-spin|data-chat-elapsed/);
});
