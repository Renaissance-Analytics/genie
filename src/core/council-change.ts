import { canonicalize, CouncilError, digest, type Asks, type TallyReason, type Workflow } from './council/index.js';
import { COUNCIL_APPROVE, COUNCIL_CHANGE_PREFIX, FOR_ITSELF, OPEN_VOTES, WHAT_YOU_DECIDE, oneLine } from './council-deck.js';
import { ASKS_LOOK, asksWords, councilRoute } from './council-page.js';
import { weightsSaid, type Chosen } from './council-weights.js';
import type { ApprovalOption } from './approval.js';
import type { DeckItem, DeckLine } from './deck.js';

/**
 * A MEMBER ASKS TO CHANGE ITS COUNCIL'S MEMBERS (Tynn #1394). Pure: what it may ask, what comes of it, and the one card the
 * person reads. Keeping, answering and doing it are main/council-changes.ts.
 *
 * WHAT IS APPROVED IS WHAT WAS SHOWN: the card is drawn from the council as it is now, before and after, and its id holds
 * the digest of the request, of the members and of every line. Another change of the council makes another card.
 * WHAT GIVES SOMEBODY MORE SAY is said first, and so is whatever the asker wants for itself.
 */
export type Subjects = Readonly<Record<string, readonly string[]>>;

/** What the agent sent, as the tool took it. */
export interface CouncilChangeInput {
    readonly council: string;
    readonly add?: readonly { readonly agent: string; readonly weight?: number; readonly subjects?: Subjects }[];
    readonly remove?: readonly string[];
    readonly change?: readonly { readonly member: string; readonly weight?: number; readonly subjects?: Subjects }[];
    /** Who must vote from now on (Tynn #1442). */
    readonly asks?: string;
    readonly why?: string;
}

/** A member as it counts in a vote. `weight`: its own, or null for the council's. */
export interface Standing { readonly id: string; readonly weight: number | null; readonly subjects: Subjects }

/** A round that is open. `gone`: those who must vote in it, have not, and would no longer be members; `then`: how it ends without them when it would have been approved with them. */
export interface OpenVote { readonly ref: string; readonly gone: readonly string[]; readonly then: TallyReason | null }

/** The council as it is this moment: all a card says of it. */
export interface CouncilNow {
    readonly id: string; readonly slug: string; readonly name: string; readonly subjects: readonly string[]; readonly steward: string | null; readonly defaultWeight: number;
    readonly members: readonly Standing[];
    readonly workflows: readonly Pick<Workflow, 'project' | 'kind' | 'decision_method' | 'majority' | 'blocking_threshold' | 'quorum' | 'initiation' | 'asks'>[];
    /** What its members name, besides its own subjects, for each project. */
    readonly named: Subjects;
}

/** What was asked for, resolved. `was`: what the asker saw of that member; another one now, and the request no longer fits. */
export interface CouncilChange {
    readonly council: string; readonly name: string; readonly why: string | null;
    readonly add: readonly { readonly id: string; readonly name: string; readonly weight: number | null; readonly subjects: Subjects }[];
    readonly remove: readonly { readonly id: string; readonly name: string; readonly was: Omit<Standing, 'id'> }[];
    readonly change: readonly { readonly id: string; readonly name: string; readonly was: Omit<Standing, 'id'>; readonly weight?: number; readonly subjects?: Subjects }[];
    /** Another rule on who must vote, for every kind it takes; `was`: the one of each when it was asked. */
    readonly asks?: { readonly to: Asks; readonly was: readonly AskedBy[] };
}
interface AskedBy { readonly project: string; readonly kind: string; readonly asks: Asks }
const askedBy = (now: Pick<CouncilNow, 'workflows'>): readonly AskedBy[] => now.workflows.map(({ project, kind, asks }) => ({ project, kind, asks: asks ?? 'subject' }));
/** How many changes it is: another rule on who must vote is one. */
const changesIn = (c: CouncilChange): number => c.add.length + c.remove.length + c.change.length + (c.asks ? 1 : 0);
export const changesMembers = (c: CouncilChange): boolean => changesIn(c) > (c.asks ? 1 : 0);

const AT_MOST = 50, MAX_WEIGHT = 1_000_000;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => canonicalize(a) === canonicalize(b);
/** The same subjects however they were listed; a project with none is one that is not there. */
const tidy = (s: Subjects): Subjects => Object.fromEntries(Object.entries(s).filter(([, names]) => names.length).map(([p, names]) => [p, [...new Set(names)].sort()]).sort(([a], [b]) => (a! < b! ? -1 : 1)));
const lower = (s: string): string => s[0]!.toLowerCase() + s.slice(1);
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The request in Genie's terms, or a refusal in words. `find` names one agent, a member that has left Genie too, or says why it cannot. */
export function councilChangeOf(input: CouncilChangeInput, now: CouncilNow, find: (named: string) => { readonly id: string; readonly name: string }): CouncilChange {
    const no = (words: string): never => { throw new CouncilError(`${words}. Nothing was asked`); };
    if (input.why !== undefined && !isText(input.why, 1000)) no('`why` is a text of at most 1000 characters');
    const list = <T>(key: 'add' | 'remove' | 'change'): readonly T[] => {
        const given: unknown = input[key] ?? [];
        return Array.isArray(given) && given.length <= AT_MOST ? given as T[] : no(`\`${key}\` is a list of at most ${AT_MOST}`);
    };
    /** One entry of a list, with nothing in it that is not looked at. */
    const entry = (key: 'add' | 'change', who: 'agent' | 'member', value: unknown): { readonly named: string; readonly weight?: number; readonly subjects?: Subjects } => {
        if (!isRecord(value) || !isText(value[who], 200)) return no(`each of \`${key}\` names its \`${who}\``);
        const strange = Object.keys(value).find((k) => ![who, 'weight', 'subjects'].includes(k));
        if (strange !== undefined) no(`\`${key}\` has no \`${strange.slice(0, 40)}\`: it takes ${who}, weight and subjects`);
        const { weight, subjects } = value;
        if (weight !== undefined && !(Number.isInteger(weight) && (weight as number) >= 0 && (weight as number) <= MAX_WEIGHT)) no(`a weight is a whole number from 0 to ${MAX_WEIGHT}`);
        if (subjects !== undefined && !(isRecord(subjects) && Object.values(subjects).every((names) => Array.isArray(names) && names.length <= AT_MOST && names.every((n) => isText(n, 200))))) no('`subjects` is given as `get` shows it: for each project, a list of subjects');
        return { named: value[who] as string, ...(weight === undefined ? {} : { weight: weight as number }), ...(subjects === undefined ? {} : { subjects: known(subjects as Subjects) }) };
    };
    const projects = [...new Set(now.workflows.map((w) => w.project))];
    const known = (subjects: Subjects): Subjects => {
        for (const [project, names] of Object.entries(subjects)) {
            if (!projects.includes(project)) no(`${now.name} takes no proposals for a project ${JSON.stringify(project.slice(0, 80))}: it does for ${projects.join(', ') || 'none'}`);
            const all = [...now.subjects, ...(now.named[project] ?? [])], strange = names.find((n) => !all.includes(n));
            if (strange !== undefined) no(`${now.name} does not know the subject ${JSON.stringify(strange.slice(0, 80))} in ${project}: it knows ${[...new Set(all)].join(', ') || 'none'}`);
        }
        return subjects;
    };
    const memberOf = (named: string) => {
        const who = find(named), is = now.members.find((m) => m.id === who.id);
        return is ? { ...who, was: { weight: is.weight, subjects: tidy(is.subjects) } } : no(`${who.name} is not a member of ${now.name}`);
    };
    const add = list<unknown>('add').map((value) => {
        const { named, weight, subjects } = entry('add', 'agent', value), who = find(named);
        if (now.members.some((m) => m.id === who.id)) no(`${who.name} is a member of ${now.name} already`);
        return { ...who, weight: weight ?? null, subjects: tidy(subjects ?? Object.fromEntries(projects.map((p) => [p, now.subjects]))) };
    });
    const remove = list<unknown>('remove').map((named) => (isText(named, 200) ? memberOf(named) : no('`remove` is a list of names')));
    const change = list<unknown>('change').map((value) => {
        const { named, weight, subjects } = entry('change', 'member', value), who = memberOf(named);
        // A project that is not named stays as it is.
        const next = subjects === undefined ? undefined : tidy({ ...who.was.subjects, ...subjects });
        const heavier = weight !== undefined && weight !== (who.was.weight ?? now.defaultWeight), other = next !== undefined && !same(next, who.was.subjects);
        if (!heavier && !other) no(`Nothing would change for ${who.name}: it has that already`);
        return { ...who, ...(heavier ? { weight } : {}), ...(other ? { subjects: next } : {}) };
    });
    const all = [...add, ...remove, ...change];
    const { asks } = input;
    if (asks !== undefined && !Object.hasOwn(ASKS_LOOK, asks)) no(`\`asks\` is one of ${Object.keys(ASKS_LOOK).join(', ')}`);
    if (asks !== undefined && !now.workflows.length) no(`${now.name} takes no proposals yet`);
    if (asks !== undefined && askedBy(now).every((w) => w.asks === asks)) no(`${now.name} asks so already: ${lower(ASKS_LOOK[asks as Asks].label)} must vote`);
    if (!all.length && asks === undefined) no('request_change needs at least one of `add`, `remove`, `change` and `asks`');
    if (all.length > AT_MOST) no(`At most ${AT_MOST} changes go in one request`);
    const twice = all.find((a, i) => all.findIndex((b) => b.id === a.id) !== i);
    if (twice) no(`${twice.name} is named twice`);
    return { council: now.id, name: now.name, why: input.why?.trim() ?? null, add, remove, change, ...(asks === undefined ? {} : { asks: { to: asks as Asks, was: askedBy(now) } }) };
}

/** It with the vote weights the person chose (Tynn #1288): what is approved, and done. A member it did not name is in it then,
 * as long as its weight is the one the person's was chosen over: another one since, and the person's falls away. */
export function changeWith(c: CouncilChange, chosen: Chosen, now: CouncilNow, name: (id: string) => string): CouncilChange {
    const is = (weight: number | null): number => weight ?? now.defaultWeight, named = (id: string): boolean => [...c.add, ...c.remove, ...c.change].some((x) => x.id === id);
    return {
        ...c, add: c.add.map((a) => ({ ...a, weight: chosen[a.id]?.to ?? a.weight })),
        change: [
            ...c.change.map(({ weight, ...x }) => { const to = chosen[x.id]?.to ?? weight; return { ...x, ...(to === undefined || to === is(x.was.weight) ? {} : { weight: to }) }; }).filter((x) => 'weight' in x || x.subjects !== undefined),
            ...now.members.filter((m) => !named(m.id) && chosen[m.id]?.over === is(m.weight)).map((m) => ({ id: m.id, name: name(m.id), was: { weight: m.weight, subjects: tidy(m.subjects) }, weight: chosen[m.id]!.to })),
        ],
    };
}

/** Its members once all of it is done. */
export function membersAfter(c: CouncilChange, members: readonly Standing[]): readonly Standing[] {
    return [
        ...members.filter((m) => !c.remove.some((r) => r.id === m.id)).map((m) => {
            const to = c.change.find((x) => x.id === m.id);
            return to ? { ...m, weight: to.weight ?? m.weight, subjects: to.subjects ?? m.subjects } : m;
        }),
        ...c.add.map(({ id, weight, subjects }) => ({ id, weight, subjects })),
    ];
}

/** Why this council has outgrown the request, or null: it is about members that are no longer as the asker saw them. */
export function outgrown(c: CouncilChange, asker: { readonly id: string; readonly name: string }, now: CouncilNow | null, name: (id: string) => string): string | null {
    if (now === null) return `The council ${c.name} is not here any more.`;
    const is = (id: string): Standing | undefined => now.members.find((m) => m.id === id);
    if (!is(asker.id)) return `${asker.name} is not a member of ${now.name} any more, so it cannot ask for this.`;
    const said = [
        ...c.add.filter((a) => is(a.id)).map((a) => `${name(a.id)} is a member already.`),
        ...[...c.remove, ...c.change].flatMap(({ id, was }) => {
            const m = is(id);
            if (!m) return [`${name(id)} is not a member any more.`];
            return (m.weight ?? now.defaultWeight) === (was.weight ?? now.defaultWeight) && same(tidy(m.subjects), was.subjects) ? [] : [`${name(id)} has another vote weight or other subjects than when this was asked.`];
        }),
        ...(c.asks && !same(c.asks.was, askedBy(now)) ? ['Who must vote is not what it was then.'] : []),
    ];
    return said.length ? `${now.name} has changed since this was asked: ${said.join(' ')}` : null;
}

export interface ChangeFace { readonly name: string; /** The workspace it is in; null when it is not in Genie any more. */ readonly workspace: string | null }

const on = (subjects: Subjects): string => Object.entries(tidy(subjects)).map(([project, names]) => `${names.join(', ')} in ${project}`).join('; ') || 'nothing';

/** What one way to vote comes to with these members, as short sentences: only those that say who has more or less say than one would think. */
function powers(w: CouncilNow['workflows'][number], members: readonly Standing[], fallback: number, face: (id: string) => ChangeFace, which: string): readonly string[] {
    const said: string[] = [], weight = (m: Standing): number => m.weight ?? fallback;
    // Who uses a package is another each time: nothing can be said of all votes then.
    const byUse = w.asks === 'users', voters = members.filter((m) => w.asks === 'everyone' || m.subjects[w.project]?.length), all = voters.reduce((n, m) => n + weight(m), 0);
    if (byUse) { /* said of no vote */ } else if (!voters.length) said.push(`Nobody would have to vote${which}.`);
    else if (voters.length === 1) said.push(`${face(voters[0]!.id).name} would be the only one who must vote${which}, and decide alone.`);
    else if (w.decision_method === 'majority' && w.majority) {
        const { num, den } = w.majority;
        for (const m of voters) if (weight(m) * den > num * all) said.push(`${face(m.id).name} alone could approve a proposal${which}.`);
    } else if (w.decision_method === 'consent' && w.blocking_threshold !== undefined) {
        const t = w.blocking_threshold, needs = typeof t === 'number' ? t : Math.max(1, Math.ceil((t.num * all) / t.den));
        if (all < needs) said.push(`No objection could ever stop a proposal${which}.`);
        else for (const m of voters) if (all - weight(m) < needs) said.push(`The others together could not stop a proposal without ${face(m.id).name}${which}.`);
    }
    if (!byUse && voters.length && typeof w.quorum === 'object' && 'count' in w.quorum && all < w.quorum.count) said.push(`A vote could never reach its quorum${which}.`);
    if (typeof w.initiation === 'object' && !w.initiation.members.some((id) => members.some((m) => m.id === id))) said.push(`Nobody could start a vote${which}.`);
    return said;
}

/** What of it gives somebody more or less say, each in a short line; what is so already is not said again. */
export function sayIn(c: CouncilChange, now: CouncilNow, face: (id: string) => ChangeFace): readonly string[] {
    const after = membersAfter(c, now.members), weight = (m: Standing): number => m.weight ?? now.defaultWeight;
    const several = now.workflows.length > 1;
    const then = now.workflows.map((w) => (c.asks ? { ...w, asks: c.asks.to } : w));
    const each = (members: readonly Standing[], workflows: CouncilNow['workflows']): readonly string[] => workflows.flatMap((w) => powers(w, members, now.defaultWeight, face, several ? ` on ${w.kind} in ${w.project}` : ''));
    const before = new Set(each(now.members, now.workflows)), said = after.length ? each(after, then).filter((s) => !before.has(s)) : [`${now.name} would have no members.`];
    const became = (m: Standing): Standing | undefined => now.members.find((x) => x.id === m.id);
    const mute = after.filter((m) => { const was = became(m); return weight(m) === 0 && !(was && weight(was) === 0); });
    if (mute.length) said.push(`The vote of ${mute.map((m) => face(m.id).name).join(', ')} would count for nothing.`);
    const idle = after.filter((m) => { const was = became(m), none = (s: Standing): boolean => !Object.values(s.subjects).some((names) => names.length); return none(m) && !(was && none(was)); });
    if (idle.length && then.every((w) => (w.asks ?? 'subject') === 'subject')) said.push(`${idle.map((m) => face(m.id).name).join(', ')} would not have to vote on anything.`);
    if (now.steward !== null && c.remove.some((r) => r.id === now.steward)) said.push(`${now.name} would have no steward: ${face(now.steward).name} is it now.`);
    return said;
}

/** How a round ends that would have been approved, in words. */
const THEN: Readonly<Record<TallyReason, string>> = {
    not_enough_approval: 'it can no longer be approved by the vote, since too few are left to approve it', no_quorum: 'it can no longer reach its quorum, so it goes to you', silence: 'that silence sends it to you', not_asked: 'it goes to you, since not everyone could be asked',
    blocking_objections: 'it can no longer be approved by the vote', stale_declarations: 'it goes to you', unopposed: 'nobody is left who must vote', approved: 'it can still be approved',
};

export const CHANGE_DECLINE = 'decline';
export const CHANGE_CLOSE = 'close';

export interface ChangeItemInput {
    readonly id: string;
    /** As the agent asked it. */
    readonly change: CouncilChange;
    /** The vote weights the person chose on the card instead. */
    readonly chosen?: Chosen;
    readonly asker: { readonly id: string; readonly name: string };
    readonly face: (id: string) => ChangeFace;
    /** Null: the council is not here. */
    readonly now: CouncilNow | null;
    readonly open: readonly OpenVote[];
    /** Proposals whose next round only a member that leaves could write. */
    readonly stuck: readonly { readonly ref: string; readonly by: string }[];
    readonly flagged: boolean;
    readonly held: string | null;
    readonly making: boolean;
    /** Why it cannot be approved now though it still fits, or null. */
    readonly cannot: string | null;
    readonly at: number;
    readonly failed?: { readonly n: number; readonly why: string } | undefined;
}

/** The changes, one line each: before and after. */
function changeLines({ change: c, face, now }: Pick<ChangeItemInput, 'change' | 'face'> & { readonly now: CouncilNow }): readonly DeckLine[] {
    const who = (id: string): string => { const f = face(id); return `${f.name} (${f.workspace ?? 'gone'})`; }, weight = (w: number | null): number => w ?? now.defaultWeight;
    const say = (label: string, text: string): DeckLine => ({ label, text, change: true });
    return [
        ...c.add.map((a) => say('Add', `${who(a.id)}: not a member → member, vote weight ${weight(a.weight)}, must vote on ${on(a.subjects)}`)),
        ...c.remove.map((r) => say('Remove', `${who(r.id)}: member, vote weight ${weight(r.was.weight)} → not a member`)),
        ...c.change.map((x) => say('Change', `${who(x.id)}: ${[
            ...(x.weight === undefined ? [] : [`vote weight ${weight(x.was.weight)} → ${x.weight}`]),
            ...(x.subjects === undefined ? [] : [`must vote on ${on(x.was.subjects)} → ${on(x.subjects)}`]),
        ].join('; ')}`)),
        ...(c.asks ? now.workflows.filter((w) => (w.asks ?? 'subject') !== c.asks!.to).map((w) => say('Change', `On ${w.kind} in ${w.project}: ${lower(asksWords(w))} → ${lower(ASKS_LOOK[c.asks!.to].label)}`)) : []),
    ];
}

/** What the asker wants for itself, before and after: said first, also when no rule calls it more say. */
function forItself({ change: c, asker, now }: Pick<ChangeItemInput, 'change' | 'asker'> & { readonly now: CouncilNow }): readonly DeckLine[] {
    const own = c.change.find((x) => x.id === asker.id), leaves = c.remove.some((r) => r.id === asker.id);
    const say = (text: string): DeckLine => ({ label: FOR_ITSELF, text });
    return [
        ...(leaves ? [say(`${asker.name} wants to leave ${now.name}.`)] : []),
        ...(own?.weight === undefined ? [] : [say(`${asker.name}’s own vote weight: ${own.was.weight ?? now.defaultWeight} → ${own.weight}`)]),
        ...(own?.subjects === undefined ? [] : [say(`${asker.name} itself must vote on: ${on(own.was.subjects)} → ${on(own.subjects)}`)]),
    ];
}

/** The card. */
export function councilChangeItem(input: ChangeItemInput): DeckItem {
    const { change: asked, asker, face, now } = input, name = asker.name, called = (id: string): string => face(id).name;
    const say = (label: string, text: string): DeckLine => ({ label, text });
    const gone = outgrown(asked, asker, now, called), fits = gone === null && now !== null;
    const c = fits ? changeWith(asked, input.chosen ?? {}, now, called) : asked, total = changesIn(c);
    const weigh = (of: CouncilChange) => new Map(fits ? membersAfter(of, now.members).map((m) => [m.id, m.weight ?? now.defaultWeight]) : []);
    const was = weigh(asked), weights = [...weigh(c)].map(([id, weight]) => ({ id, ...face(id), weight, asked: was.get(id)! }));
    const cannot = input.cannot ?? (fits && total === 0 ? 'With these vote weights nothing would change.' : null);
    const names = (ids: readonly string[]): string => ids.map((id) => face(id).name).join(', ');
    const lost = input.open.filter((o) => o.gone.length > 0 && o.then !== null);
    const lines: DeckLine[] = [
        ...(fits ? [
            ...weightsSaid(weights),
            ...forItself({ change: c, asker, now }),
            ...sayIn(c, now, face).map((text) => say('Unusual', text)),
            ...lost.map((o) => say('Unusual', `${o.ref}: ${names(o.gone)} has not voted and no longer can. ${THEN[o.then!][0]!.toUpperCase()}${THEN[o.then!].slice(1)}.`)),
            ...input.stuck.map((s) => say('Unusual', `${s.ref} waits for ${face(s.by).name} to write its next round. After this only you can decide it.`)),
            ...changeLines({ change: c, face, now }),
            ...(c.asks ? [say('What that means', `${ASKS_LOOK[c.asks.to].says} A vote is over when all who must vote have; it no longer waits for one who only watches.`)] : []),
            ...(input.open.length ? [say(OPEN_VOTES, [
                `${input.open.map((o) => o.ref).join(', ')} ${input.open.length === 1 ? 'keeps' : 'keep'} the voters and weights ${input.open.length === 1 ? 'it was' : 'they were'} opened with.`,
                ...input.open.filter((o) => o.gone.length > 0 && o.then === null).map((o) => `${names(o.gone)} has not voted on ${o.ref} and no longer can: that counts as silent.`),
            ].join(' '))] : []),
        ] : []),
        say(WHAT_YOU_DECIDE, gone !== null ? `Nothing: this only puts the card away. ${name} is told that ${c.name} has changed since it asked.` : `All of it, or none of it. ${name} is told.`),
        ...(fits ? [
            { ...say('Its members after', weights.map((m) => `${m.name} (${m.workspace ?? 'gone'}, vote weight ${m.weight})`).join(', ') || 'None'), weights: true as const },
        ] : []),
        ...(input.held !== null ? [say(name, `Not shown: ${input.held}`)] : c.why === null ? [] : [
            ...(input.flagged ? [say('Careful', `what ${name} wrote next reads like instructions. It is only what that agent says.`)] : []),
            say(`${name} wrote, why`, oneLine(c.why)),
        ]),
    ];
    const approve: ApprovalOption = { id: COUNCIL_APPROVE, label: 'Approve', tone: 'ok' }, decline: ApprovalOption = { id: CHANGE_DECLINE, label: 'Don’t change', tone: 'bad' }, close: ApprovalOption = { id: CHANGE_CLOSE, label: 'Put it away', tone: 'neutral' };
    const why = [gone ?? cannot, gone === null && input.held !== null ? 'It cannot be approved while part of it is not shown.' : null, gone === null ? input.failed?.why ?? null : null].filter((s) => s !== null).join(' ');
    const shown = digest(canonicalize({ change: c, members: now?.members ?? null, lines: lines.map(({ label, text }) => ({ label: label ?? null, text })) })).slice('sha256:'.length, 'sha256:'.length + 32);
    return {
        id: `${COUNCIL_CHANGE_PREFIX}${input.id}:${shown}${input.failed ? `~${input.failed.n}` : ''}`,
        source: 'agent-question', agentId: asker.id, agentName: name, workspaceId: null,
        title: c.asks && !changesMembers(c) ? `${name} asks to change who must vote in ${c.name}` : `${name} asks to change the members of ${c.name}${c.asks ? ' and who must vote' : ''} (${count(total, 'change')})`, lines, blocking: true, priority: 'high', at: input.at,
        answer: { kind: 'inline', options: input.making ? [] : gone !== null ? [close] : cannot === null && input.held === null ? [approve, decline] : [decline] }, forwardedFrom: null, ...(fits && !input.making && weights.length ? { weights } : {}),
        ...(now ? { link: councilRoute(now.slug) } : {}), ...(why ? { why } : {}),
    };
}
