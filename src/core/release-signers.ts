/**
 * WHO SIGNS A RELEASE (Tynn #1820; tynn.ai #1813): the owner, the owner or any agent with the release manager role, or people and
 * agents that are named. What tynn.ai's Rules page says about each choice before it is saved, in the same words (its
 * rules/signers.js), for the one repository a card of the Rules page changes. Tynn decides who may sign; this only says it.
 */
import type { RulesOwnerView, RuleValue } from './tynn-rules.js';

export const SIGNOFF = 'release.signoff';
export const BY_ROLE = 'release_manager_agent';
const AGENT = 'agent:';

export interface SignerPerson { readonly id: string; readonly name: string; readonly you: boolean }
/** `no`: a No of its own keeps it from signing everywhere. */
export interface SignerAgent { readonly id: string; readonly name: string; readonly manager: boolean; readonly active: boolean; readonly no: boolean }
/** Everybody who can be named. Only a Tynn that takes agents here sends it, and only to somebody who may open the rules. */
export interface ReleaseSigners { readonly people: readonly SignerPerson[]; readonly agents: readonly SignerAgent[] }

export const agentIn = (who: string): string | null => (who.startsWith(AGENT) ? who.slice(AGENT.length) : null);
export const agentAs = (id: string): string => `${AGENT}${id}`;
export const isSigner = (who: unknown): who is string => typeof who === 'string' && /^(?:[0-9]+|agent:[0-9a-z]+)$/i.test(who);
const joined = (list: readonly string[]): string => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

export interface ListedSigner { readonly who: string; readonly agent: boolean; /** Not one of those who can be named any more. */ readonly gone: boolean; readonly name: string }
export function onTheList(signers: ReleaseSigners, value: readonly string[]): ListedSigner[] {
    return value.map((who) => {
        const id = agentIn(who);
        if (id !== null) {
            const agent = signers.agents.find((a) => a.id === id);
            return { who, agent: true, gone: !agent, name: agent?.name ?? 'An agent that is gone' };
        }
        const person = signers.people.find((p) => p.id === who);
        return { who, agent: false, gone: !person, name: person ? (person.you ? 'You' : person.name) : 'Somebody who left' };
    });
}

/** Who signs, in words and never by id; null = a value without words of its own. Without the lists only how many are named. */
export function signerWords(signers: ReleaseSigners | null, value: unknown): string | null {
    if (value === BY_ROLE) return 'You, or any release manager agent';
    if (!Array.isArray(value)) return null;
    const named = value.map(String);
    if (signers) return joined(onTheList(signers, named).map((s) => s.name));
    const agents = named.filter((who) => agentIn(who) !== null).length, people = named.length - agents;
    return `${joined([...(people > 0 ? [`${people} ${people === 1 ? 'person' : 'people'}`] : []), ...(agents > 0 ? [`${agents} ${agents === 1 ? 'agent' : 'agents'}`] : [])])} named in Tynn`;
}

const RELEASES = 'permissions.release';
/** Where tynn.ai keeps "Never" for one agent (RuleKeys::approvalChain of marking a release as released). */
const APPROVALS = ['approvals.work.release.finish', 'approvals.work.release.default', 'approvals.default'] as const;
const LEVELS: readonly unknown[] = ['auto', 'agent-audit', 'human-confirm', 'human-only'];
const NEVER = 'human-only';
const given = (v: unknown): boolean => v !== null && v !== undefined && v !== '';

/** What keeps an agent from signing in this repository: a No of its own, one for it there, or the repository's for every agent. */
function noAt(view: RulesOwnerView, agent: SignerAgent, repositoryId: string): 'own' | 'there' | 'everybody' | null {
    const own = view.agents.find((a) => a.id === agent.id)?.ruleset.rules ?? {};
    const exception = (key: string) => view.overrides.find((o) => o.revokedAt === null && o.agentId === agent.id && o.repositoryId === repositoryId && o.key === key);
    const said = APPROVALS.map(exception).map((o) => o && { own: !given(o.value), level: given(o.value) ? o.value : own[o.key] }).find((s) => s && LEVELS.includes(s.level));
    if (said?.level === NEVER) return said.own ? 'own' : 'there';
    const answer = exception(RELEASES);
    if (answer) return (given(answer.value) ? answer.value : own[RELEASES]) === 'allow' ? null : given(answer.value) ? 'there' : 'own';
    const place = view.repositories.find((r) => r.id === repositoryId)?.ruleset.rules[RELEASES];
    if (given(place) && place !== 'allow') return 'everybody';
    return agent.no || (!said && own[APPROVALS[0]] === NEVER) ? 'own' : null;
}

export interface Signing {
    /** The agents this choice lets sign. */
    readonly can: readonly string[];
    /** Why another that is named may not; `agent`: whose rules say so. */
    readonly notes: readonly { readonly words: string; readonly agent?: string }[];
    /** What to know when nobody is left who could. */
    readonly stuck: string | null;
}
export function signing(view: RulesOwnerView, signers: ReleaseSigners, repository: { readonly id: string; readonly name: string }, value: RuleValue): Signing {
    const listed = Array.isArray(value) ? onTheList(signers, value as readonly string[]) : [];
    const agents = value === BY_ROLE ? signers.agents.filter((a) => a.manager) : listed.flatMap((s) => signers.agents.find((a) => a.id === agentIn(s.who)) ?? []);
    const can: string[] = [];
    const notes: { words: string; agent?: string }[] = [];
    let everybody = false;
    for (const agent of agents) {
        if (!agent.active) { notes.push({ words: `${agent.name} cannot sign now: it is not active.` }); continue; }
        const no = noAt(view, agent, repository.id);
        if (no === null) can.push(agent.name);
        else if (no === 'everybody') everybody = true;
        else notes.push({ agent: agent.id, words: no === 'own' ? `${agent.name} still may not sign: releasing is set to No for it.` : `${agent.name} still may not sign in ${repository.name}: releasing is set to No for it there.` });
    }
    if (everybody) notes.push({ words: 'No agent can sign: “Mark a release as released” is set to Never for every agent.' });
    if (listed.some((s) => s.agent && s.gone)) notes.push({ words: 'An agent that is gone is still on the list.' });
    const nobody = listed.length > 0 && can.length === 0 && !listed.some((s) => !s.agent && !s.gone);
    return { can, notes, stuck: nobody ? 'Nobody on this list could sign now, so nothing could be released.' : null };
}

/** What naming these agents gives them; null when it names none that could sign. */
export function gives(value: RuleValue, can: readonly string[]): { readonly who: string; readonly lines: readonly string[] } | null {
    if (value !== BY_ROLE && can.length === 0) return null;
    const one = value !== BY_ROLE && can.length === 1;
    const it = one ? 'It' : 'They', them = one ? 'it' : 'them';
    return {
        who: value === BY_ROLE ? 'agents with this role' : can.length > 3 ? 'these agents' : joined(can),
        lines: [
            `${it} may sign a finished release and mark it as released, without asking you.`,
            `${it} may do this also where releasing was never answered for ${them}. A “No” stays a “No”.`,
            'The record says that an agent signed. It never looks like your signature.',
            'It allows no deployment, and no agent can change this rule.',
            `${it} ${one ? 'signs' : 'sign'} only with a key made by you, or by somebody else who may sign here.`,
        ],
    };
}

export const NOBODY_NAMED = 'Choose at least one person or agent.';
/** All of it in one text, for somebody who hears the page. */
export function aloud(value: RuleValue, { can, notes, stuck }: Signing): string {
    const gift = gives(value, can);
    return [...(Array.isArray(value) && value.length === 0 ? [NOBODY_NAMED] : []), ...notes.map((n) => n.words), stuck, gift && `What this gives ${gift.who}: ${gift.lines.join(' ')}`].filter(Boolean).join(' ');
}
/** Who has the role now, under that choice. */
export function managersNow(signers: ReleaseSigners): string {
    const now = signers.agents.filter((a) => a.manager && a.active).map((a) => a.name);
    return now.length > 0 ? `Now: ${joined(now)}. An agent that gets the role later may sign too.` : 'No agent has this role now. One that gets it later may sign.';
}
