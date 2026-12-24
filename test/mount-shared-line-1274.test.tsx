// @vitest-environment happy-dom
import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ImportedAgent } from '../src/core/agent-adoption.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { AgentRosterView, ImportedAgentsView } from '../src/renderer/components/ImportedAgents.js';
import { control } from './helpers/control-markup.js';

/** THE MOUNT STEP NAMES WHAT A SHARED AGENT MAY DO MORE (Tynn #1274): one line on its row, one click to take it all. */
type Props = Record<string, unknown> & { children?: ReactNode };
function findAll(node: ReactNode, match: (p: Props) => boolean, out: Props[] = []): Props[] {
    if (Array.isArray(node)) { for (const n of node) findAll(n, match, out); return out; }
    if (!isValidElement(node)) return out;
    const props = node.props as Props;
    if (match(props)) out.push(props);
    findAll(props.children, match, out);
    return out;
}
const row = (name: string, over: object = {}): ImportedAgent => ({ name, provider: 'claude', instructions: `.agents/${name}/AGENT.md`, refusal: null, ...over }) as ImportedAgent;
const wider = { autoApprove: true, accessScope: 'all' };
const agents = [row('atlas', { shared: wider }), row('bolt')];
const noop = () => {};
const screens = [
    ['after an add', 'Adopt', (busy: string | null, act: (...a: unknown[]) => void) => ImportedAgentsView({ workspaceName: 'Acme', path: null, agents, busy, notice: null, error: null, onAdopt: act, onOpen: noop })],
    ['the workspace’s agents', 'Reattach', (busy: string | null, act: (...a: unknown[]) => void) => AgentRosterView({ registered: [], onDisk: agents, busy, notice: null, error: null, onReattach: act })],
] as const;

describe.each(screens)('%s', (_name, verb, view) => {
    it('says it on that agent’s row, once, in plain words, with its button', () => {
        const html = renderToStaticMarkup(<>{view(null, noop)}</>);
        expect(html.match(/data-shared-settings=""/g)).toHaveLength(1);
        expect(html).toMatch(/data-imported-agent="atlas"[\s\S]*?Shared in Tynn: works without asking you first and takes messages from agents in every workspace\.[\s\S]*?data-imported-agent="bolt"/);
        expect(control(html, 'data-with-shared="atlas"')).toMatchObject({ tag: 'button', fancy: true, text: `${verb} with these settings` });
        expect(html).not.toContain('data-with-shared="bolt"');
    });

    it('one click takes them all with the mount; the ordinary button mounts without them', () => {
        const did: unknown[][] = [];
        const ui = view(null, (...a) => did.push(a));
        for (const b of findAll(ui, (p) => p['data-with-shared'] === 'atlas' || p['data-agent'] === 'atlas')) (b.onClick as () => void)();
        expect(did).toHaveLength(2);
        expect(did).toContainEqual(['atlas']);
        expect(did).toContainEqual(['atlas', wider]);
    });

    it('a window that may only look shows the line, and its button is off', () => {
        const button = (why: string | null) => { document.body.innerHTML = renderToStaticMarkup(<OnlyLookProvider reason={why}>{view(null, noop)}</OnlyLookProvider>); return document.querySelector('[data-with-shared="atlas"]')!; };
        expect(button(null).closest('fieldset[disabled]')).toBeNull();
        expect(button('View only.').closest('fieldset[disabled]')).not.toBeNull();
        expect(document.body.textContent).toContain('Shared in Tynn:');
    });

    it('while an agent is being mounted this button waits too', () => {
        const html = renderToStaticMarkup(<>{view('bolt', noop)}</>);
        expect(control(html, 'data-with-shared="atlas"')!.open).toMatch(/\sdisabled=""/);
    });
});
