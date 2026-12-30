import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { META_PARENT_TOOL_CALL } from '@particle-academy/prism-acp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import { SessionHost } from '../src/main/session-host.js';

/**
 * A HELPER'S CALL IS NOT ITS AGENT'S TURN (Tynn #1535). Measured in tynn's ledger, 2026-12-29: its reply had ended at 18:17:04, a
 * background helper's next call opened a turn for it at 18:17:07, and it was "in the middle of a turn" for the whole update: asked to
 * finish, waited for, and told after the restart that its turn had been cut.
 */
const noTree: ProcessTree = { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) };
const END = { stopReason: 'end_turn' as const, isError: false, raw: null };
let dir: string, host: SessionHost, events: DriverEvents, prompts: string[], id: AgentId;
const helperCall = (toolCallId: string, status = 'pending') => { events.onUpdate?.({ sessionUpdate: status === 'pending' ? 'tool_call' : 'tool_call_update', toolCallId, title: 'Bash', kind: 'execute', status, rawInput: { command: 'npm test' }, _meta: { [META_PARENT_TOOL_CALL]: 'toolu_spawner' } } as never); };
const turns = () => host.rowsFor(id).filter((r) => r.event.kind === 'turn').length;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-1535-'));
    prompts = [];
    host = new SessionHost({ userData: dir, processTree: noTree, driverFor: () => (options) => {
        events = options.events;
        return { start: () => {}, prompt: (text) => { prompts.push(String(text)); }, kill: () => {}, cancel: () => {}, cliSessionId: null };
    } });
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' });
    id = record.id;
    expect(host.start(record, dir)).toEqual({ ok: true });
});
afterEach(async () => { host.stopAll(); await host.settled(); await rm(dir, { recursive: true, force: true }); });

describe('a background helper goes on after its agent\'s reply has ended', () => {
    it('its calls open no turn, and the agent takes the next message at once', () => {
        host.prompt(id, 'start a helper');
        events.onTurnEnd?.(END);
        const before = turns();
        helperCall('h1'); helperCall('h1', 'completed'); helperCall('h2');
        expect(host.inTurn(id)).toBe(false);
        expect(host.probe(id)?.turnState).toBe('idle');
        expect(turns()).toBe(before);
        host.prompt(id, 'and now?');
        expect(prompts).toHaveLength(2);
        expect(host.inTurn(id)).toBe(true);
    });

    it('nor before any turn of this run has ended', () => {
        helperCall('h1');
        expect(host.probe(id)?.turnState).toBe('idle');
    });

    it('CONTROL: the agent\'s own call or reply opens one, also while a helper works', () => {
        host.prompt(id, 'start a helper');
        events.onTurnEnd?.(END);
        helperCall('h1');
        const before = turns();
        events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The helper is done.' } } as never);
        expect(host.inTurn(id)).toBe(true);
        expect(turns()).toBe(before + 1);
        events.onTurnEnd?.({ ...END, unsolicited: true });
        expect(host.inTurn(id)).toBe(false);
        events.onUpdate?.({ sessionUpdate: 'tool_call', toolCallId: 'own', title: 'Bash', kind: 'execute', status: 'pending', rawInput: {} } as never);
        expect(host.inTurn(id)).toBe(true);
    });
});
