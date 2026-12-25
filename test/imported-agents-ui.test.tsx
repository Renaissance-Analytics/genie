import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { importedAgents } from '../src/core/agent-adoption.js';
import { ImportedAgentsView } from '../src/renderer/components/ImportedAgents.js';
import { control } from './helpers/control-markup.js';

/**
 * "IT CAME WITH AGENTS" ON SCREEN (Add workspace parity item 6; Genie 1's WorkspaceBroughtAgents + ImportedAgents): after an
 * add, the agents the workspace brought, each with Adopt — or the reason it cannot be adopted — and Open workspace. Offered,
 * never automatic; Genie reads the file and never rewrites it, and says so.
 */

type Props = Record<string, unknown> & { children?: ReactNode };
function findAll(node: ReactNode, match: (p: Props) => boolean, out: Props[] = []): Props[] {
    if (Array.isArray(node)) { for (const n of node) findAll(n, match, out); return out; }
    if (!isValidElement(node)) return out;
    const props = node.props as Props;
    if (match(props)) out.push(props);
    findAll(props.children, match, out);
    return out;
}
const noop = () => {};
const agents = importedAgents({ files: [{ folder: 'atlas' }, { folder: 'bolt' }, { folder: 'tynn' }], configs: { bolt: { purpose: 'b', provider: 'codex' } }, registered: [] });
const base = { workspaceId: 'acme', workspaceName: 'Acme', path: '/w/acme.agi', agents, mounted: {}, onMount: noop, onOpen: noop };

describe('the workspace came with agents', () => {
    it('says what happened and lists every file, a Mount for each one Genie can take (COUNTED: two)', () => {
        const html = renderToStaticMarkup(<ImportedAgentsView {...base} />);
        expect(html).toContain('Acme is ready, and it came with agents');
        expect(html).toContain('3 agents already belong to this project and are not on this computer yet.');
        expect(html.match(/data-action="mount-agent"/g)?.length).toBe(2);
        expect(html).toMatch(/data-imported-agent="bolt"[\s\S]*?codex/i);
        // The refused one is shown with its reason and no button.
        expect(html).toMatch(/data-imported-agent="tynn"[\s\S]*?reserved name/);
        expect(html).not.toMatch(/data-action="mount-agent"[^>]*data-agent="tynn"/);
        expect(html).toContain('data-action="open-workspace"');
    });

    it('Mount mounts THAT agent; Open workspace opens it', () => {
        const did: string[] = [];
        const ui = ImportedAgentsView({ ...base, onMount: (n) => did.push(`mount:${n}`), onOpen: () => did.push('open') });
        for (const b of findAll(ui, (p) => p['data-action'] === 'mount-agent' || p['data-action'] === 'open-workspace')) ((b.run ?? b.onClick) as () => void)();
        expect(did.sort()).toEqual(['mount:atlas', 'mount:bolt', 'open']);
    });

    it('a mounted one stays in its place, says so, and says what it still misses; the others keep their button', () => {
        const html = renderToStaticMarkup(<ImportedAgentsView {...base} mounted={{ atlas: 'This agent gets its Tynn key when you sign in to Tynn.', bolt: '' }} />);
        expect([...html.matchAll(/data-agent-row="([^"]+)"/g)].map((m) => m[1])).toEqual(['atlas', 'bolt', 'tynn']);
        expect(html.match(/data-mounted=""/g)?.length).toBe(2);
        expect(html, 'the one Genie cannot take').toContain('1 agent already belongs to this project and is not on this computer yet.');
        const all = renderToStaticMarkup(<ImportedAgentsView {...base} agents={agents.filter((a) => a.refusal === null)} mounted={{ atlas: '', bolt: '' }} />);
        expect(all).toContain('Every one of them is on this computer now.');
        expect(all).not.toContain('not on this computer yet');
        expect(html.match(/data-mount-note=""/g)?.length).toBe(1);
        expect(html).not.toContain('data-action="mount-agent"');
        const one = renderToStaticMarkup(<ImportedAgentsView {...base} mounted={{ bolt: '' }} />);
        expect(control(one, 'data-agent="atlas"')).toMatchObject({ tag: 'button', fancy: true, text: 'Mount' });
    });
});
