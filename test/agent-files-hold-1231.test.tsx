import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentFilesReport, FilesHold } from '../src/core/agent-files-health.js';
import { AgentFilesCard } from '../src/renderer/components/AgentFilesCard.js';
import { control } from './helpers/control-markup.js';

/** THE AGENT FILES CARD WHILE GENIE WRITES NOTHING (Tynn #1231): one sentence with the reason, never "current". */
const draw = (held: FilesHold, page: string | null = null) => {
    const report: AgentFilesReport = { workspacePath: '/w/orbit', at: Date.now(), source: 'you', changed: [], failed: [], held };
    return renderToStaticMarkup(<AgentFilesCard workspaceId="orbit" report={report} results={[]} problem={null} onSync={() => {}} held={page} trust={null} />);
};
const said = (html: string) => /<p data-agent-files-held=""[^>]*>([^<]*)</.exec(html)?.[1] ?? '';
const off = (html: string) => control(html, 'data-action="ws-sync-agent-files"')!.open.includes(' disabled=""');

describe('the card while Genie writes nothing', () => {
    it.each([
        ['untrusted', 'this workspace is not trusted'],
        ['unread', 'could not read whether this workspace is trusted; it tries again by itself'],
        ['no-hosting', 'its hosting did not start'],
    ] as const)('%s: one sentence, who asked last, and Sync now can still be pressed', (held, words) => {
        const html = draw(held);
        expect(said(html)).toContain(words);
        expect(said(html).match(/[.](\s|$)/g)).toHaveLength(1);
        expect(html).toContain('by you · ');
        expect(html).not.toMatch(/>current</);
        expect(control(html, 'data-action="ws-sync-agent-files"')).toMatchObject({ text: 'Sync now' });
        expect(off(html)).toBe(false);
    });

    it('what the page itself knows is said once, in place of the host’s word, and there is nothing to press', () => {
        const html = draw('untrusted', 'Wake it first.');
        expect(said(html)).toBe('Wake it first.');
        expect(html).not.toContain('is not trusted');
        expect(off(html)).toBe(true);
    });
});
