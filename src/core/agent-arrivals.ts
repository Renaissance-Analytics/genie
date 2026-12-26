import type { DeckItem } from './deck.js';
import type { AgentRecord } from './identity.js';

/** Nothing arrives yet (Tynn #1277): the shape the tests are written against. */
export interface Waits { readonly by: string | null; readonly at: string | null; readonly words: string; readonly token: string }
export const AGENT_WIDER_DECK_PREFIX = 'genie:agent-wider:';
export const widerIn = (_id: string): { readonly agentId: string; readonly token: string } | null => null;
export const widerDeckItem = (agent: Pick<AgentRecord, 'id' | 'name' | 'workspaceId'>, _waits: Waits, now: number): DeckItem => ({ id: '', source: 'genie', agentId: agent.id, agentName: agent.name, workspaceId: agent.workspaceId, title: '', blocking: false, priority: 'normal', at: now, answer: { kind: 'inline', options: [] }, forwardedFrom: null });
