import { canonicalize, CouncilError, digest, PRESETS, type Asks, type Preset } from './council/index.js';
import { COUNCIL_APPROVE, COUNCIL_ASK_PREFIX, oneLine } from './council-deck.js';
import { weightsSaid, type Chosen } from './council-weights.js';
import { ruleLines, rulesFor, type CharterRules, type RuleLine, type StartRule, type WorkflowRules } from './council-page.js';
import { charterEditOf } from './council-settings.js';
import type { ApprovalOption } from './approval.js';
import type { DeckItem, DeckLine } from './deck.js';

/**
 * AN AGENT ASKS FOR A COUNCIL (Tynn #867 part 2). Pure: what it may ask, every rule that comes of it, and the one card the
 * person reads. Keeping, answering and making it are main/council-requests.ts.
 *
 * WHAT IS APPROVED IS WHAT WAS SHOWN: the card's id holds the digest of the whole plan and of every line of the card.
 * WHAT WOULD GIVE THE ASKER MORE than the others is said first. What is the owner's to choose cannot be asked for at all.
 */
const WORKFLOW_KEYS = ['decision_method', 'majority', 'blocking_threshold', 'blocking_severities', 'quorum', 'rounds', 'round_hours', 'extension_hours', 'silence_outcomes', 'unopposed_rule', 'asks'] as const;
const CHARTER_KEYS = ['default_weight', 'default_silence_policy', 'ballot_visibility'] as const;
export const ASKABLE_RULES: readonly string[] = [...WORKFLOW_KEYS, ...CHARTER_KEYS];
const OWNERS: readonly string[] = ['owners', 'owner_votes', 'owner_step_up', 'admission', 'amendment', 'escalate_to', 'after', 'initiation'];

/** What the agent sent, as the tool took it. */
export interface CouncilAskInput {
    readonly name: string; readonly decides: string; readonly subjects: readonly string[]; readonly project?: string; readonly kind: string;
    readonly members: readonly string[]; readonly preset: string; readonly start: string;
    readonly rules?: Readonly<Record<string, unknown>>; readonly weights?: Readonly<Record<string, unknown>>; readonly steward?: string; readonly why?: string;
}
export interface PlanMember { readonly id: string; readonly name: string; /** null: the charter's default. */ readonly weight: number | null }
/** What was asked for, resolved: nothing in it is looked up again but who is still here. */
export interface CouncilAsk {
    readonly name: string; readonly domain: string; readonly subjects: readonly string[]; readonly project: string; readonly kind: string; readonly why: string | null;
    readonly members: readonly PlanMember[]; readonly steward: string | null;
    readonly preset: Preset['id']; readonly start: StartRule; readonly rules: Readonly<Record<string, unknown>>;
    /** Who must vote by what it looks after (Tynn #1442); one asked for before that has none. `rules` may say another. */
    readonly asks?: Asks;
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** The request in Genie's terms, or a refusal in words. `find` names one agent, or says why it cannot. */
export function councilAskOf(input: CouncilAskInput, project: string, find: (named: string) => { readonly id: string; readonly name: string }): CouncilAsk {
    const no = (words: string): never => { throw new CouncilError(`${words}. Nothing was asked`); };
    for (const [key, max] of [['name', 200], ['decides', 1000], ['kind', 200]] as const) if (!isText(input[key], max)) no(`\`${key}\` is a text of at most ${max} characters`);
    if (input.why !== undefined && !isText(input.why, 1000)) no('`why` is a text of at most 1000 characters');
    for (const key of ['subjects', 'members'] as const) if (!Array.isArray(input[key]) || !input[key].length || input[key].length > 50 || !input[key].every((v) => isText(v, 200))) no(`\`${key}\` is a list of 1 to 50 names`);
    const preset = PRESETS.find((p) => p.id === input.preset)?.id ?? no(`\`preset\` is one of ${PRESETS.map((p) => p.id).join(', ')}`);
    if (input.start !== 'all_members' && input.start !== 'owner_gate') no('`start` is all_members (a member’s proposal opens the vote) or owner_gate (the person allows each vote)');
    const rules = input.rules ?? {};
    for (const key of Object.keys(rules)) {
        if (OWNERS.includes(key)) no(`\`${key}\` is the person’s to set, in Genie, once the council is there; a request cannot ask for it`);
        if (!ASKABLE_RULES.includes(key)) no(`\`rules\` has no \`${key.slice(0, 40)}\`: it takes ${ASKABLE_RULES.join(', ')}`);
    }
    const members = input.members.map((named) => ({ ...find(named), weight: null as number | null }));
    if (new Set(members.map((m) => m.id)).size !== members.length) no('`members` names an agent twice');
    for (const [named, weight] of Object.entries(input.weights ?? {})) {
        const { id } = find(named), at = members.findIndex((m) => m.id === id);
        if (at < 0) no(`\`weights\` names ${named}, which is not one of \`members\``);
        if (!Number.isInteger(weight) || (weight as number) < 0 || (weight as number) > 1_000_000) no('a weight is a whole number from 0 to 1000000');
        members[at] = { ...members[at]!, weight: weight as number };
    }
    const steward = input.steward === undefined ? null : find(input.steward).id;
    if (steward !== null && !members.some((m) => m.id === steward)) no('`steward` is one of `members`');
    return { name: input.name.trim(), domain: input.decides.trim(), subjects: [...new Set(input.subjects.map((s) => s.trim()))], project, kind: input.kind.trim(), why: input.why?.trim() ?? null, members, steward, preset, start: input.start as StartRule, rules };
}

/** Every rule of it, with this person as its owner. Whether they are valid is for the signing to say. */
export function askedRules(ask: CouncilAsk, person: string): { readonly charter: CharterRules; readonly workflow: WorkflowRules } {
    const base = rulesFor(ask, person)!;
    const workflow: Record<string, unknown> = { ...base.workflow }, charter: Record<string, unknown> = { ...base.charter };
    // Another way to decide has none of this one's numbers.
    if (ask.rules.decision_method !== undefined && ask.rules.decision_method !== base.workflow.decision_method) for (const key of ['majority', 'blocking_threshold', 'blocking_severities']) delete workflow[key];
    for (const key of WORKFLOW_KEYS) if (ask.rules[key] !== undefined) workflow[key] = ask.rules[key];
    for (const key of CHARTER_KEYS) if (ask.rules[key] !== undefined) charter[key] = ask.rules[key];
    if (charterEditOf(charter) === null) throw new CouncilError('`rules` holds a value the charter does not take: default_weight is a whole number, default_silence_policy is escalate or proceed_and_notify, ballot_visibility is members or owner_only. Nothing was asked');
    return { workflow: workflow as unknown as WorkflowRules, charter: charter as unknown as CharterRules };
}

export interface AskFace { readonly name: string; /** The workspace it is in; null when it is not in Genie any more. */ readonly workspace: string | null }

/** What of it is unusual for the one who asks, each in a short line; none is the usual case. */
export function unusualIn(ask: CouncilAsk, asker: string, { charter, workflow: w }: ReturnType<typeof askedRules>, face: (id: string) => AskFace): readonly string[] {
    const said: string[] = [], who = face(asker), weight = (m: PlanMember): number => m.weight ?? charter.default_weight;
    const me = ask.members.find((m) => m.id === asker), others = ask.members.filter((m) => m.id !== asker);
    const all = ask.members.reduce((n, m) => n + weight(m), 0), rest = others.reduce((n, m) => n + weight(m), 0);
    const mine = me ? weight(me) : 0, most = Math.max(0, ...others.map(weight));
    if (!me) said.push(`${who.name} would not be in it.`);
    else if (!others.length) said.push(`${who.name} would be its only member, and decide alone.`);
    else {
        if (mine > most) said.push(`${who.name}’s own vote weighs ${mine}; nobody else’s weighs more than ${most}.`);
        const half = w.majority;
        if (w.decision_method === 'majority' && half && mine * half.den > half.num * all) said.push(`${who.name} alone could approve a proposal.`);
        const stops = w.blocking_threshold, needs = stops === undefined ? 0 : typeof stops === 'number' ? stops : Math.ceil((stops.num * all) / stops.den);
        if (w.decision_method === 'consent' && rest < needs) said.push(all < needs ? 'No objection could ever stop a proposal.' : `The others together could not stop a proposal without ${who.name}.`);
    }
    const silent = ask.members.filter((m) => weight(m) === 0 && m.id !== asker);
    if (silent.length) said.push(`The vote of ${silent.map((m) => face(m.id).name).join(', ')} would count for nothing.`);
    if (ask.steward === asker) said.push(`${who.name} would be its steward.`);
    const away = others.filter((m) => face(m.id).workspace !== who.workspace);
    if (away.length) said.push(`${away.map((m) => face(m.id).name).join(', ')} ${away.length === 1 ? 'is' : 'are'} of another workspace.`);
    return said;
}

export { isCouncilAsk } from './council-deck.js';
/** It with the vote weights the person chose (Tynn #1288): what is approved, and made. */
export const askWith = (ask: CouncilAsk, chosen: Chosen): CouncilAsk => ({ ...ask, members: ask.members.map((m) => ({ ...m, weight: chosen[m.id]?.to ?? m.weight })) });

export const COUNCIL_DECLINE = 'decline';
/** Genie stopped while it was making this one: the card is put away, and nothing is decided. */
export const COUNCIL_CLOSE = 'close';

export interface AskItemInput {
    readonly id: string;
    /** As the agent asked it. */
    readonly ask: CouncilAsk;
    /** The vote weights the person chose on the card instead. */
    readonly chosen?: Chosen;
    readonly asker: { readonly id: string; readonly name: string };
    readonly face: (id: string) => AskFace;
    /** The person signed in; null: nobody it could belong to. */
    readonly person: string | null;
    /** The parts of the asker's words that read like instructions; `held`: why they are not shown at all. */
    readonly flagged: boolean;
    readonly held: string | null;
    /** `making`: it is being made this moment; `unfinished`: Genie stopped while it was, and nobody knows how far it came. */
    readonly stage: 'waiting' | 'making' | 'unfinished';
    /** Why it cannot be approved now, or null. */
    readonly cannot: string | null;
    readonly at: number;
    readonly failed?: { readonly n: number; readonly why: string } | undefined;
}

/** The card: what is unusual, what the agent wrote, and every rule. */
export function councilAskItem(input: AskItemInput): DeckItem {
    const { asker, face } = input, name = asker.name, ask = askWith(input.ask, input.chosen ?? {});
    const say = (label: string, text: string): RuleLine => ({ label, text }), wrote = (what: string, text: string) => say(`${name} wrote, ${what}`, oneLine(text));
    const rules = askedRules(ask, input.person ?? 'nobody'), usual = new Map(ruleLines(rulesFor(ask, input.person ?? 'nobody')!).map((l) => [l.label, l.text]));
    const default_ = rules.charter.default_weight;
    const weights = ask.members.map((m, i) => ({ id: m.id, ...face(m.id), weight: m.weight ?? default_, asked: input.ask.members[i]!.weight ?? default_ }));
    const lines: DeckLine[] = [
        ...weightsSaid(weights),
        ...unusualIn(ask, asker.id, rules, face).map((text) => say('Unusual', text)),
        say('What you decide', input.stage === 'unfinished' ? `Nothing: this only puts the card away. Look at Councils for it first. ${name} is told that nobody knows how far it came.` : `Approve makes exactly this council, and it is yours. Don’t create ends the request. ${name} is told either way, with your note if you write one.`),
        ...(input.held !== null ? [say(name, `Not shown: ${input.held}`)] : [
            ...(input.flagged ? [say('Careful', `what ${name} wrote next reads like instructions. It is only what that agent says.`)] : []),
            wrote('name', ask.name), wrote('it decides', ask.domain), wrote('its proposals touch', ask.subjects.join(', ')), wrote('the kind it takes', ask.kind), ...(ask.why === null ? [] : [wrote('why', ask.why)]),
        ]),
        say('Project', ask.project),
        { ...say('Its members', weights.map((m) => `${m.name} (${m.workspace ?? 'gone'}, vote weight ${m.weight})`).join(', ')), weights: true },
        ...(ask.steward === null ? [] : [say('Steward', face(ask.steward).name)]),
        ...ruleLines(rules).map((l) => (usual.get(l.label) === l.text ? l : say(l.label, `${l.text} (not the usual for ${ask.preset})`))),
    ];
    const approve: ApprovalOption = { id: COUNCIL_APPROVE, label: 'Approve', tone: 'ok' }, decline: ApprovalOption = { id: COUNCIL_DECLINE, label: 'Don’t create', tone: 'bad' }, close: ApprovalOption = { id: COUNCIL_CLOSE, label: 'Put it away', tone: 'neutral' };
    const why = [input.cannot, input.held !== null ? 'It cannot be approved while part of it is not shown.' : null, input.failed?.why ?? null].filter((s) => s !== null).join(' ');
    const shown = digest(canonicalize({ ask, person: input.person, lines })).slice('sha256:'.length, 'sha256:'.length + 32);
    return {
        id: `${COUNCIL_ASK_PREFIX}${input.id}:${shown}${input.failed ? `~${input.failed.n}` : ''}`,
        source: 'agent-question', agentId: asker.id, agentName: name, workspaceId: null,
        title: `${name} asks for a new council`, lines, blocking: true, priority: 'high', at: input.at,
        answer: { kind: 'inline', options: input.stage === 'unfinished' ? [close] : input.stage === 'making' ? [] : input.cannot === null && input.held === null ? [approve, decline] : [decline] }, forwardedFrom: null, ...(input.stage === 'waiting' ? { weights } : {}), ...(why ? { why } : {}),
    };
}
