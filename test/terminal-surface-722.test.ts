import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { describe, expect, it } from 'vitest';
import { mintAgentId } from '../src/core/identity.js';
import { sharedProtocol } from '../src/core/genie-protocol.js';
import { needsPerson, showTerminalRoute } from '../src/core/terminal-surface.js';
import { KnowledgeStore } from '../src/main/knowledge-store.js';
import { moreGenieTools, type TerminalsPort } from '../src/main/mcp-tools-more.js';
import type { Caller, ToolContext } from '../src/main/mcp-tools.js';
import type { OpenedByAgent } from '../src/main/terminal-asks.js';

/**
 * A TERMINAL AN AGENT STARTS FOR THE PERSON IS SHOWN TO THEM, AND THE AGENT IS TOLD TRUTHFULLY WHETHER IT IS ON SCREEN
 * (Tynn #722; the owner, 2026-11-14: the prism agent said "The publish is running in a Genie terminal you can see. It's
 * paused at npm's two-factor step", but no terminal had opened anywhere the owner could see).
 */
const atlas: Caller = { agentId: mintAgentId(), agentName: 'atlas', workspaceId: 'tynn', workspacePath: '/w/tynn' };
const ctx: ToolContext = { server: 'genie', tool: 'manageTerminals', headers: {} };

/** `window`: whether one is open. `absent`: nothing keeps what waits. */
function rig(options: { window?: boolean | 'absent'; dnd?: boolean } = {}) {
    const kept: OpenedByAgent[] = [];
    const port: TerminalsPort = {
        list: () => [],
        open: () => ({ id: 'term_1', pid: 101, shell: 'bash', scrollback: '' }),
        write: () => true,
        scrollback: () => '',
        scrollbackCap: 50,
    };
    const tools = moreGenieTools({
        knowledge: KnowledgeStore.open(mkdtempSync(join(tmpdir(), 'genie2-terminal-surface-722-'))),
        terminals: port,
        approve: async () => 'allowed',
        resolveCaller: () => atlas,
        quiet: () => options.dnd === true,
        ...(options.window === 'absent' ? {} : { asks: (terminal: OpenedByAgent) => { kept.push(terminal); return options.window !== false; } }),
    } as Parameters<typeof moreGenieTools>[0]);
    const create = async (args: JsonObject) => {
        const reg = tools.find((t) => t.definition.name === 'manageTerminals')!;
        const r = await reg.handler({ terminalId: 't', action: 'create', ...args }, ctx);
        return JSON.parse(r.text) as { ok: boolean; visibility?: string; onScreen?: boolean; note?: string };
    };
    return { create, kept };
}

describe('the terminal tool says whether the terminal is on screen', () => {
    it('with nothing that can show it, the result says it is only running in the BACKGROUND, and not on screen', async () => {
        const r = await rig({ window: 'absent' }).create({ command: 'npm test' });
        expect(r).toMatchObject({ ok: true, visibility: 'background', onScreen: false });
        expect(r.note).toMatch(/background/i);
    });

    it('a terminal made for the person is put in front of them, in its workspace, and the result says what was done', async () => {
        const h = rig();
        const r = await h.create({ command: 'npm publish', forPerson: true });
        expect(h.kept).toEqual([{ workspaceId: 'tynn', terminalId: 'term_1', agentId: atlas.agentId, agentName: 'atlas', forPerson: true }]);
        expect(r.visibility).toBe('offered');
        // Honest: a Show terminal button is in front of them; the terminal itself is not on screen until they click.
        expect(r.onScreen).toBe(false);
        expect(r.note).toMatch(/Show terminal/);
    });

    it('under Do Not Disturb the agent is told that the button comes when that ends, and not that it is there (Tynn #1768)', async () => {
        const r = await rig({ dnd: true }).create({ command: 'npm publish', forPerson: true });
        expect(r).toMatchObject({ visibility: 'held', onScreen: false });
        expect(r.note).toMatch(/Do not disturb is on/);
        expect(r.note).not.toMatch(/is now in front/);
    });

    it('no window is open: the agent is told that the person sees nothing yet, and that it is there when they open Genie (Tynn #1821)', async () => {
        const h = rig({ window: false }), r = await h.create({ command: 'npm publish', forPerson: true });
        expect(r).toMatchObject({ visibility: 'later', onScreen: false });
        expect(r.note).toMatch(/No window of Genie is open now/);
        expect(h.kept).toHaveLength(1);
    });

    it('an ordinary terminal is in the background, and is kept too: what it prints may ask for the person (Tynn #1821)', async () => {
        const h = rig(), r = await h.create({ command: 'npm test' });
        expect(r).toMatchObject({ visibility: 'background', onScreen: false });
        expect(h.kept).toEqual([expect.objectContaining({ terminalId: 'term_1', forPerson: false })]);
    });
});

describe('what counts as a prompt for the person', () => {
    it.each(['Enter one-time password:', 'Password: ', 'Enter passphrase for key', 'Continue? [y/N]', 'Username for https://github.com:', 'Enter verification code', 'Press Enter to open the browser'])('%s', (text) => {
        expect(needsPerson(text)).toBe(true);
    });
    it.each(['Compiling 12 files', 'npm WARN deprecated foo', '12 passed (3s)', 'passwords.ts updated'])('control: %s is not', (text) => {
        expect(needsPerson(text)).toBe(false);
    });
});

describe('Show terminal opens the workspace’s Terminals tab', () => {
    it('is the workspace route on its terminals view', () => {
        expect(showTerminalRoute('ws_01HTYNN')).toBe('genie://workspace/ws_01HTYNN?view=terminals');
    });
});

describe('the protocol', () => {
    it('says never to tell the person something is on their screen unless the tool said so', () => {
        expect(sharedProtocol([])).toContain('Never tell the person something is on their screen unless the tool said so');
    });
});
