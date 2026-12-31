import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { FilesPanel } from '../src/renderer/components/FilesPanel.js';

/** Two rows in a narrow place: the agent's empty page beside its plan, and the bar of the files window. */
const classes = (html: string, action: string): string[] => new RegExp(`<button[^>]*data-action="${action}"[^>]*>`).exec(html)![0].match(/class="([^"]*)"/)![1]!.split(' ');

describe('in a narrow place', () => {
    it('the empty page’s buttons go onto a second line, and a long persona path is cut inside its button', () => {
        const html = renderToStaticMarkup(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/tynn', instructions: '.agents/atlas/AGENT.md' }} session={null} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 1_000_000} workspace={{ id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' }} />);
        expect(/<div class="([^"]*)" data-empty-actions=""|<div data-empty-actions="" class="([^"]*)"/.exec(html)?.slice(1).join('')).toContain('flex-wrap');
        expect(classes(html, 'edit-persona')).toEqual(expect.arrayContaining(['max-w-full', 'min-w-0']));
        expect(html).toMatch(/<span class="[^"]*truncate[^"]*">\.agents\/atlas\/AGENT\.md<\/span>/);
    });

    it('the files window’s Dock it back stays on one line; the workspace’s path gives way', () => {
        const html = renderToStaticMarkup(<FilesPanel workspace={{ id: 'tynn', name: 'tynn', path: '/w/tynn' }} tree={[]} state={{ files: [], activity: [], unreported: [], changed: null }} tabs={[]} open={null} pinned={false} popped onSelect={() => {}} onCloseTab={() => {}} onPin={() => {}} onClose={() => {}} />);
        expect(classes(html, 'bring-back-files')).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
        expect(html).toMatch(/<span data-files-of=""[^>]*class="[^"]*truncate[^"]*">tynn · \/w\/tynn<\/span>/);
    });
});
