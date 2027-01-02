import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { importedAgents } from '../src/core/agent-adoption.js';
import { lookedAgain, type ArchivedAgent, type LeavingAgent } from '../src/core/agent-archive.js';
import type { DeletePlan } from '../src/core/agent-ops.js';
import { AgentRosterView, type AgentRosterViewProps } from '../src/renderer/components/ImportedAgents.js';
import { RemoveAgentForm } from '../src/renderer/components/RemoveAgentForm.js';
import { control } from './helpers/control-markup.js';

/**
 * AN AGENT DELETED FOR EVERYONE, ON SCREEN (Tynn #1275): the question says for whom it goes, one that waits says for what and
 * can be cancelled, and those archived in Tynn are folded away with a Restore each.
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
const noop = (): void => {};
const OWNERS_ONLY = 'Only the owner of this computer can change this.';
const onDisk = importedAgents({ files: [{ folder: 'bolt' }], configs: { bolt: { purpose: 'b', provider: 'codex' } }, registered: [] });
const base: AgentRosterViewProps = { workspaceId: 'acme', registered: [{ id: 'agent_a', name: 'atlas', provider: 'claude' }], onDisk, error: null, onMount: noop, onUnmount: noop, onSettleLeaving: noop, onRestore: noop };
const html = (over: Partial<AgentRosterViewProps>): string => renderToStaticMarkup(<AgentRosterView {...base} {...over} />);
const leaves = (state: LeavingAgent['state'], name = 'cobalt'): LeavingAgent => ({ id: 'left-1', name, provider: 'codex', state });
const cobalt: ArchivedAgent = { remoteId: 'remote-9', name: 'cobalt', provider: 'codex' };
const actions = (markup: string): string[] => [...markup.matchAll(/data-action="(leaving-[a-z]+)"/g)].map((m) => m[1]!);

describe('one deleted here that is not archived yet', () => {
    it.each([
        ['signed-out', /signed in/, ['leaving-keep']],
        ['no-answer', /once Tynn answers/, ['leaving-keep']],
        ['cannot-restore', /once Tynn can restore agents/, ['leaving-keep']],
        ['used-again', /somebody has set it up again/, ['leaving-archive', 'leaving-dismiss']],
        ['not-allowed', /on this computer only.*no such project for your account, or your account may not change its agents/, ['leaving-dismiss']],
    ] as const)('%s says what it waits for, and what can be pressed', (state, words, buttons) => {
        const markup = html({ leaving: [leaves(state)] });
        expect(markup).toContain(`data-leaving-state="${state}"`);
        expect(markup).toMatch(words);
        expect(actions(markup)).toEqual(buttons);
    });
    it('one being archived this moment works, and cannot be pressed', () => {
        const markup = html({ leaving: [leaves('sending')] });
        expect(markup).toContain('Archiving…');
        expect(actions(markup)).toEqual([]);
    });
    it('a window that may not archive in Tynn does not stop it either: it reads what waits, and whose it is to change (Tynn #1832)', () => {
        for (const state of ['used-again', 'no-answer', 'not-allowed'] as const) {
            const markup = html({ leaving: [leaves(state)], canArchive: false });
            expect(markup).toContain(`data-leaving-state="${state}"`);
            expect(actions(markup), state).toEqual([]);
            expect(markup.split(OWNERS_ONLY), state).toHaveLength(2);
            expect(html({ leaving: [leaves(state)] }), 'CONTROL').not.toContain(OWNERS_ONLY);
        }
        // One being archived this moment has nothing to press for anybody.
        expect(html({ leaving: [leaves('sending')], canArchive: false })).not.toContain(OWNERS_ONLY);
    });
    it('its press names it and the choice', () => {
        const did: string[] = [];
        const ui = AgentRosterView({ ...base, leaving: [leaves('used-again')], onSettleLeaving: (id, choice) => did.push(`${id}:${choice}`) });
        for (const b of findAll(ui, (p) => String(p['data-action']).startsWith('leaving-'))) (b.run as () => void)();
        expect(did).toEqual(['left-1:archive', 'left-1:dismiss']);
    });
    it('it is one row: its files here and its place in Tynn make no second one; one mounted again is that agent', () => {
        const rows = (m: string): string[] => [...m.matchAll(/data-agent-row="([^"]+)"/g)].map((x) => x[1]!);
        const twice = html({ leaving: [leaves('cannot-restore', 'bolt')], inTynn: [{ name: 'bolt', provider: 'codex' }] });
        expect(rows(twice)).toEqual(['atlas', 'bolt']);
        expect(twice).toContain('data-leaving-agent="bolt"');
        expect(twice).not.toContain('data-action="mount-agent"');
        expect(html({ leaving: [leaves('cannot-restore', 'atlas')] })).not.toContain('data-leaving-agent');
    });
});

describe('those archived in Tynn', () => {
    it('one whose files are here says so to everybody; who may not restore it reads whose it is (Tynn #1832)', () => {
        const bolt: ArchivedAgent = { remoteId: 'remote-8', name: 'bolt', provider: 'codex' }, { onRestore: _none, ...others } = base;
        const said = renderToStaticMarkup(<AgentRosterView {...others} archived={[bolt]} canArchive={false} />);
        expect(said).toContain('Archived in Tynn, for everyone.');
        expect(said).toContain(OWNERS_ONLY);
        expect(said).not.toContain('data-action="restore-agent"');
        const may = html({ archived: [bolt] });
        expect([may.includes('data-action="restore-agent"'), may.includes(OWNERS_ONLY)], 'CONTROL').toEqual([true, false]);
    });
    it('are folded away under the list, each with Restore; with none there is no fold', () => {
        const markup = html({ archived: [cobalt] });
        expect(markup).toMatch(/<details data-archived-agents=""[^>]*><summary[^>]*>Archived \(1\)<\/summary>/);
        expect(markup, 'closed').not.toMatch(/<details[^>]*\sopen/);
        expect(control(markup, 'data-action="restore-agent"')).toMatchObject({ tag: 'button', fancy: true, text: 'Restore' });
        expect(html({ archived: [] })).not.toContain('data-archived-agents');
    });
    it('what can be pressed on a waiting row looks like Restore', () => {
        const look = (markup: string, action: string): string | undefined => markup.match(/<button[^>]*>/g)?.find((b) => b.includes(`data-action="${action}"`))?.match(/class="([^"]*)"/)?.[1];
        const restore = look(html({ archived: [cobalt] }), 'restore-agent');
        expect(restore).toBeTruthy();
        expect(look(html({ leaving: [leaves('cannot-restore')] }), 'leaving-keep')).toBe(restore);
        expect(look(html({ leaving: [leaves('used-again')] }), 'leaving-dismiss')).toBe(restore);
        expect(look(html({ leaving: [leaves('not-allowed')] }), 'leaving-dismiss')).toBe(restore);
    });
    it('one with a folder here has its Restore on that row, and not a second time under Archived', () => {
        const markup = html({ archived: [{ ...cobalt, name: 'bolt' }] });
        expect(markup).toMatch(/data-agent-row="bolt"[\s\S]*data-archived-here=""[\s\S]*data-action="restore-agent"/);
        expect(markup).not.toContain('data-archived-agents');
        expect(markup.match(/data-action="restore-agent"/g)).toHaveLength(1);
    });
    it('Restore asks for that agent of Tynn; a window that cannot shows none', () => {
        const did: string[] = [];
        const ui = AgentRosterView({ ...base, archived: [cobalt], onRestore: (id) => did.push(id) });
        for (const b of findAll(ui, (p) => p['data-action'] === 'restore-agent')) (b.run as () => void)();
        expect(did).toEqual(['remote-9']);
        expect(html({ archived: [cobalt], onRestore: undefined })).not.toContain('restore-agent');
    });
});

describe('another look at the list', () => {
    const was = { inTynn: ['bolt'], archived: [cobalt] };
    it('that Tynn did not answer leaves what is there, so a Restore that failed can be pressed again', () => {
        expect(lookedAgain(was, { unanswered: true })).toEqual({ ...was, unanswered: true });
    });
    it('that it did answer is what counts, none too', () => {
        expect(lookedAgain(was, {})).toEqual({ inTynn: [], archived: [], unanswered: false });
        expect(lookedAgain({ inTynn: [], archived: [] }, { archived: [cobalt] })).toEqual({ inTynn: [], archived: [cobalt], unanswered: false });
    });
});

describe('the question', () => {
    const form = (plan: Partial<DeletePlan>): string => renderToStaticMarkup(<RemoveAgentForm agentId="agent_a" agentName="atlas" running={false} plan={{ outcome: 'delete', removes: [], keeps: [], external: [], ...plan }} onConfirm={noop} onCancel={noop} />);
    it('says for whom it goes, and what to know of Tynn', () => {
        const all = form({ everyone: true, note: 'You can restore it.' });
        expect(all).toContain('Delete atlas for everyone');
        expect(all).toMatch(/data-delete-note=""[^>]*>You can restore it\./);
        const here = form({});
        expect(here).toContain('Delete atlas on this computer');
        expect(here).not.toContain('data-delete-note');
        expect(form({ outcome: 'unmount' })).toContain('Unmount atlas from Genie');
    });
    it('one that stays in Tynn: on this computer, and its files are not said to go (Tynn #1832)', () => {
        const stays = renderToStaticMarkup(<RemoveAgentForm agentId="agent_a" agentName="atlas" running plan={{ outcome: 'delete', inTynn: true, note: 'It stays in Tynn.', removes: [], keeps: [], external: [] }} onConfirm={noop} onCancel={noop} />);
        expect(stays).toContain('Delete atlas on this computer');
        expect(stays).toContain('It stays in Tynn.');
        expect(stays).not.toContain('files do not');
    });
});
