import type { RulesOf } from './deploy-page.js';
import type { RuleName } from './deploy-rules.js';
import { CLOUD_NAMES, type CloudName } from './deploy-view.js';
import type { StreamEvent } from './stream-event.js';

/**
 * WHAT THE PERSON'S RULES KEPT FROM AN AGENT, FOR THE CHAT (Tynn #883; picture g4, picked by the owner, 2026-12-30). The one answer of a tool
 * that the chat draws, and only when the `deploy` tool of Genie gave it (main/mcp-tools-deploy.ts `refusedBy`). It lets nobody do anything:
 * its button goes to the place, where the person sees the plan and starts it.
 */
export interface DeployRefusal {
    readonly place: { readonly id: string; readonly name: string; readonly environment: string | null; readonly provider: CloudName };
    readonly rule: RuleName;
    readonly from: RulesOf;
}

/** How each program names Genie's tool: Claude Code, and Codex with Genie's server or its plugin. */
const NAMES: readonly string[] = ['mcp__genie__deploy', 'genie.deploy', 'genie-own.deploy'];
type ToolRow = Extract<StreamEvent, { kind: 'tool' }>;
/** A call's first row names it; the row with its answer often does not. */
export const isDeployCall = (row: Pick<ToolRow, 'name' | 'title'>): boolean => NAMES.includes(row.name ?? row.title ?? '');

/** The card's second line, and what the rule keeps, in a sentence. */
const DOES: Readonly<Record<RuleName, readonly [string, string]>> = {
    again: ['Deploy again', 'deploying again'], back: ['Go back', 'going back to an older version'], first: ['First deploy', 'the first deploy'],
    make: ['Make services', 'making services'], change: ['Change services', 'changing services'], set: ['Set variables', 'setting variables'],
    destroy: ['Destroy services', 'destroying services'], tidy: ['Clean up', 'cleaning up'],
    notKnown: ['Price not known', 'what has no known price'], over: ['Over your amount', 'what costs more than your amount'],
};
const LONGEST = 200;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= LONGEST;

function fromOf(value: unknown): RulesOf | null {
    if (!isRecord(value)) return null;
    if (value['of'] === 'workspace') return { of: 'workspace' };
    if (value['of'] === 'repo') return text(value['repo']) ? { of: 'repo', repo: value['repo'] } : null;
    return value['of'] === 'place' && text(value['placeId']) ? { of: 'place', placeId: value['placeId'] } : null;
}

/** Null: it is another answer, or not one that says all of it. */
export function readRefusal(answer: string | undefined): DeployRefusal | null {
    if (answer === undefined || !answer.includes('refused')) return null;
    let said: unknown;
    // It is an error, and a program may put words or a frame around the text of one.
    try { said = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
    if (!isRecord(said) || said['state'] !== 'refused' || said['by'] !== 'rules' || !isRecord(said['place'])) return null;
    const { id, name, environment, provider } = said['place'], from = fromOf(said['from']), rule = said['deed'];
    if (!text(id) || !text(name) || !(environment === null || text(environment)) || typeof provider !== 'string' || !Object.hasOwn(CLOUD_NAMES, provider)) return null;
    if (from === null || typeof rule !== 'string' || !Object.hasOwn(DOES, rule)) return null;
    return { place: { id, name, environment, provider: provider as CloudName }, rule: rule as RuleName, from };
}

/** A row the chat needs for the card: a call of the tool, or an answer that says so. */
export const ofRefusal = (event: StreamEvent): boolean => event.kind === 'tool' && (isDeployCall(event) || readRefusal(event.output) !== null);

export function refusalLines({ place, rule, from }: DeployRefusal): { readonly what: string; readonly why: string } {
    const [what, kept] = DOES[rule];
    const whose = from.of === 'workspace' ? 'Your rules' : from.of === 'place' ? 'Your rules for this service' : `Your rules for ${from.repo.replace(/[/]+$/, '').replace(/[.]git$/, '').split(/[/:]/).at(-1)!}`;
    return { what: place.environment === null ? what : `${what}, ${place.environment}`, why: `${whose} keep ${kept} for you. Nothing was done.` };
}
