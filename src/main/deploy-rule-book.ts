import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { looserOf, ownWithout } from '../core/deploy-rules-view.js';
import { ASK_ALWAYS, DEEDS, readOwnRules, rulesFrom, sameRules, type DeployRules, type OwnRules, type RuleName } from '../core/deploy-rules.js';
import type { Approver } from './deploy-approval.js';
import type { DeployAudit } from './deploy-audit.js';
import { repositoryKey } from './deploy-branch.js';
import type { Keychain, SecretName } from './keychain.js';

/**
 * WHERE THE PERSON'S DEPLOYMENT RULES ARE KEPT (Tynn #874). For a workspace, for one of its repositories, for one of its services.
 *
 * ONLY A PERSON CHANGES THEM, and each change is written down first. When the file cannot be read, or holds something nobody can have set,
 * nothing goes alone, and nothing is written over it: a rule that was stricter must not be lost as if it had never been set.
 *
 * RULES ARE CHANGED ON THE RULES PAGE. What was set there last has its mark in the keychain, one for each workspace. Without it none of that
 * workspace's rules counts, agents ask for everything, and the person goes through them again (Tynn #883).
 */
export type RulePlace = { readonly workspaceId: string } & ({ readonly of: 'workspace' } | { readonly of: 'repo'; readonly repo: string } | { readonly of: 'target'; readonly targetId: string });
interface Kept { readonly place: RulePlace; readonly own: OwnRules }

type Done = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface RuleBook {
    /** What holds for one service. */
    rulesFor(target: { readonly workspaceId: string; readonly id: string; readonly repo: { readonly url: string } | null }): DeployRules;
    /** Where this one rule was set for a service: at the closest place that has it. Null: nowhere, or the rules cannot be read. */
    setAt(target: Parameters<RuleBook['rulesFor']>[0], rule: RuleName): RulePlace | null;
    /** What was set at this place itself; null: the rules cannot be read, or have not their mark. */
    own(place: RulePlace): OwnRules | null;
    /** What stands at this place when its workspace's rules have not their mark: it does not count. Null: they have it, or cannot be read. */
    found(place: RulePlace): OwnRules | null;
    /** The mark of this workspace is read, once. Until then nothing goes alone there. One the keychain did not give is asked for again. */
    ready(workspaceId: string): Promise<void>;
    /** Rules without their mark count again, but for those that let agents do more than at the start: each of them is set anew by the person. */
    startAgain(workspaceId: string, by: Approver): Promise<Done>;
    /** `own` with nothing in it: this place is as the wider one again. `was`: what the person saw there; refused once it is another, so an older window puts nothing back. */
    set(place: RulePlace, own: OwnRules, by: Approver, was?: OwnRules): Promise<Done>;
}

const NOT_READ = 'Genie cannot read the deployment rules, so agents ask for everything.', NOT_THE_PERSON = 'Only the person changes the deployment rules.', GO_THROUGH = 'Go through these rules again first.', NOT_KEPT = 'Genie could not keep this, so it is as it was.';

/** Two addresses of one repository are one: a provider names it by https, and the person may reach it with a key. */
const repoKey = (url: string): string => repositoryKey(url.trim()) ?? url.trim().toLowerCase();
const keyOf = (place: RulePlace): string => JSON.stringify([place.workspaceId, place.of, place.of === 'repo' ? repoKey(place.repo) : place.of === 'target' ? place.targetId : '']);

function readKept(value: unknown): Kept | null {
    const row = value as { place?: Partial<Record<'workspaceId' | 'of' | 'repo' | 'targetId', unknown>>; own?: unknown } | null, place = row?.place, own = readOwnRules(row?.own);
    if (!place || own === null || typeof place.workspaceId !== 'string') return null;
    const right = place.of === 'workspace' || (place.of === 'repo' && typeof place.repo === 'string') || (place.of === 'target' && typeof place.targetId === 'string');
    return right ? { place: place as RulePlace, own } : null;
}

/** The mark of a workspace's rules: another one for whatever is another in them, and none of their order. */
const markOf = (workspaceId: string, rules: readonly Kept[]): string => {
    const flat = rules.map(({ place, own: { deeds, notKnown, over } }) => JSON.stringify([keyOf(place), DEEDS.map((deed) => deeds?.[deed] ?? null), notKnown ?? null, over ? [over.amount.amount, over.amount.currency, over.then] : null]));
    return createHash('sha256').update(JSON.stringify([1, workspaceId, flat.sort()]), 'utf8').digest('hex');
};
const nameOf = (workspaceId: string): SecretName => `deploy/rules/${workspaceId}`;
const some = (own: OwnRules): boolean => own.notKnown !== undefined || own.over !== undefined || Object.keys(own.deeds ?? {}).length > 0;

export function deployRuleBook(file: string, audit: Pick<DeployAudit, 'append'>, keychain: Pick<Keychain, 'get' | 'set'>): RuleBook {
    /** By workspace; null: the keychain has none. Not there: not read yet. */
    const marks = new Map<string, string | null>();
    /** Null: it is there and cannot be read. */
    const read = (): Kept[] | null => {
        let text: string;
        try { text = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; return null; }
        try {
            const { rules } = JSON.parse(text) as { rules?: unknown };
            if (!Array.isArray(rules)) return null;
            const kept = rules.map(readKept);
            return kept.every((k) => k !== null) ? kept : null;
        } catch { return null; }
    };
    const at = (all: readonly Kept[], place: RulePlace): OwnRules | undefined => all.find((k) => keyOf(k.place) === keyOf(place))?.own;
    const within = (all: readonly Kept[], workspaceId: string): Kept[] => all.filter((k) => k.place.workspaceId === workspaceId);
    /** Null: not known yet. */
    const marked = (all: readonly Kept[], workspaceId: string): boolean | null => {
        const mark = marks.get(workspaceId), mine = within(all, workspaceId);
        return mark === undefined ? null : mark === null ? mine.length === 0 : mark === markOf(workspaceId, mine);
    };
    /** The rules that count there. */
    const counted = (workspaceId: string): Kept[] | null => { const all = read(); return all !== null && marked(all, workspaceId) === true ? within(all, workspaceId) : null; };
    const ready = async (workspaceId: string): Promise<void> => {
        if (marks.has(workspaceId)) return;
        const kept = await keychain.get(nameOf(workspaceId)).catch(() => null);
        if (kept !== null && kept.kind !== 'unavailable' && !marks.has(workspaceId)) marks.set(workspaceId, kept.kind === 'value' ? kept.value : null);
    };
    for (const { place } of read() ?? []) void ready(place.workspaceId);
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = (work: () => Promise<Done>): Promise<Done> => { const mine = last.then(work); last = mine.catch(() => undefined); return mine; };
    const wrote = (workspaceId: string, result: string, target = JSON.stringify([workspaceId])): Promise<boolean> => audit.append({ actor: { kind: 'person' }, action: 'rules', result, target, workspaceId }).then(() => true, () => false);
    /** The mark first: when Genie ends between the two, nothing goes alone. */
    const keep = async (workspaceId: string, all: readonly Kept[], mine: readonly Kept[]): Promise<Done> => {
        const mark = markOf(workspaceId, mine), done = await keychain.set(nameOf(workspaceId), mark).catch((error: unknown) => ({ ok: false as const, reason: String(error) }));
        try {
            if (!done.ok) throw new Error(done.reason);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(`${file}.tmp`, JSON.stringify({ rules: [...all.filter((k) => k.place.workspaceId !== workspaceId), ...mine] }, null, 2), { mode: 0o600 });
            renameOverSync(`${file}.tmp`, file);
        } catch (error) {
            const was = marks.get(workspaceId);
            if (done.ok) await keychain.set(nameOf(workspaceId), was ?? markOf(workspaceId, [])).catch(() => undefined);
            await wrote(workspaceId, `not kept: ${error instanceof Error ? error.message : String(error)}`);
            return { ok: false, reason: NOT_KEPT };
        }
        marks.set(workspaceId, mark);
        return { ok: true };
    };

    return {
        rulesFor: ({ workspaceId, id, repo }) => {
            const all = counted(workspaceId);
            return all === null ? ASK_ALWAYS : rulesFrom([at(all, { workspaceId, of: 'workspace' }), repo === null ? undefined : at(all, { workspaceId, of: 'repo', repo: repo.url }), at(all, { workspaceId, of: 'target', targetId: id })]);
        },
        setAt: ({ workspaceId, id, repo }, rule) => {
            const all = counted(workspaceId) ?? [], has = (own: OwnRules | undefined): boolean => (rule === 'notKnown' || rule === 'over' ? own?.[rule] : own?.deeds?.[rule]) !== undefined;
            const places: RulePlace[] = [{ workspaceId, of: 'target', targetId: id }, ...(repo === null ? [] : [{ workspaceId, of: 'repo' as const, repo: repo.url }]), { workspaceId, of: 'workspace' }];
            return places.find((place) => has(at(all, place))) ?? null;
        },
        ready,
        found: (place) => { const all = read(); return all === null || marked(all, place.workspaceId) !== false ? null : at(all, place) ?? {}; },
        own: (place) => { const all = counted(place.workspaceId); return all === null ? null : at(all, place) ?? {}; },
        set: (place, own, by, was) => inTurn(async () => {
            if (by.kind !== 'person') return { ok: false, reason: NOT_THE_PERSON };
            const wanted = readOwnRules(own);
            if (wanted === null) return { ok: false, reason: 'This is not a rule Genie knows.' };
            await ready(place.workspaceId);
            const all = read(), mine = all === null ? null : counted(place.workspaceId);
            if (all === null || mine === null) return { ok: false, reason: all !== null && marked(all, place.workspaceId) === false ? GO_THROUGH : NOT_READ };
            const now = at(mine, place) ?? {};
            if (was !== undefined && !sameRules(was, now)) return { ok: false, reason: 'These rules were changed somewhere else just now. This is how they are; set it again if you still want it.' };
            if (!await wrote(place.workspaceId, `was ${JSON.stringify(now)}, is ${JSON.stringify(wanted)}`, keyOf(place))) return { ok: false, reason: 'Genie could not write this down, so the rule is as it was.' };
            return keep(place.workspaceId, all, [...mine.filter((k) => keyOf(k.place) !== keyOf(place)), ...(some(wanted) ? [{ place, own: wanted }] : [])]);
        }),
        startAgain: (workspaceId, by) => inTurn(async () => {
            if (by.kind !== 'person') return { ok: false, reason: NOT_THE_PERSON };
            await ready(workspaceId);
            const all = read(), has = all === null ? null : marked(all, workspaceId);
            if (all === null || has === null) return { ok: false, reason: NOT_READ };
            if (has) return { ok: true };
            const mine = within(all, workspaceId), kept = mine.map(({ place, own }) => ({ place, own: looserOf(own).reduce((left, { rule }) => ownWithout(left, rule), own) })).filter(({ own }) => some(own));
            if (!await wrote(workspaceId, `gone through again, was ${JSON.stringify(mine)}, is ${JSON.stringify(kept)}`)) return { ok: false, reason: 'Genie could not write this down, so nothing was changed.' };
            return keep(workspaceId, all, kept);
        }),
    };
}
