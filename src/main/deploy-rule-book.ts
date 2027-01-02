import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { looserOf, ownWithout } from '../core/deploy-rules-view.js';
import { ASK_ALWAYS, DEEDS, readOwnRules, rulesFrom, sameRules, type DeployRules, type OwnRules, type RuleName } from '../core/deploy-rules.js';
import type { Approver } from './deploy-approval.js';
import type { DeployAudit } from './deploy-audit.js';
import { repositoryKey } from '../core/repo-address.js';
import type { Keychain, SecretName } from './keychain.js';

/**
 * WHERE THE PERSON'S DEPLOYMENT RULES ARE KEPT (Tynn #874). For a workspace, for one of its repositories, for one of its services.
 *
 * ONLY A PERSON CHANGES THEM, and each change is written down first. When the file cannot be read, or holds something nobody can have set,
 * nothing goes alone, and nothing is written over it: a rule that was stricter must not be lost as if it had never been set.
 *
 * RULES ARE CHANGED ON THE RULES PAGE. What was set there last has its mark in the keychain, one for each workspace. Without it none of that
 * workspace's rules counts, agents ask for everything, and the person goes through them again (Tynn #883). While one is saved the keychain
 * holds the mark to come and the one before it, so that a stop in the middle is told from anything else.
 */
export type RulePlace = { readonly workspaceId: string } & ({ readonly of: 'workspace' } | { readonly of: 'repo'; readonly repo: string } | { readonly of: 'target'; readonly targetId: string });
interface Kept { readonly place: RulePlace; readonly own: OwnRules }

/** Why none of a workspace's rules counts. `stopped`: Genie ended while it saved one. `elsewhere`: they were not set on this Genie's Rules page. */
export type RulesWhy = 'stopped' | 'elsewhere' | 'keychain' | 'file';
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
    /** Null: they count. */
    doubt(workspaceId: string): RulesWhy | null;
    /** The mark of this workspace is read from the keychain, before each plan is judged. While that does not answer nothing goes alone there. */
    ready(workspaceId: string): Promise<void>;
    /** Rules without their mark count again, but for those that let agents do more than at the start: each of them is set anew by the person. */
    startAgain(workspaceId: string, by: Approver): Promise<Done>;
    /** `own` with nothing in it: this place is as the wider one again. `was`: what the person saw there; refused once it is another, so an older window puts nothing back. */
    set(place: RulePlace, own: OwnRules, by: Approver, was?: OwnRules): Promise<Done>;
}

const NOT_READ = 'Genie cannot read the deployment rules, so agents ask for everything.', NOT_THE_PERSON = 'Only the person changes the deployment rules.', GO_THROUGH = 'Go through these rules again first.', NOT_KEPT = 'Genie could not keep this, so it is as it was.', NO_KEYCHAIN = 'The keychain of this computer does not answer, so it is as it was.';
/** A keychain that asks its person first may take a while; one that never answers must not hold up a plan. */
const KEYCHAIN_MS = 10_000;

/** Two addresses of one repository are one: a provider names it by https, and the person may reach it with a key. */
const repoKey = (url: string): string => repositoryKey(url.trim()) ?? url.trim().toLowerCase();
const keyOf = (place: RulePlace): string => JSON.stringify([place.workspaceId, place.of, place.of === 'repo' ? repoKey(place.repo) : place.of === 'target' ? place.targetId : '']);

/** Destroying was a rule that could be let go once. Such a row reads as Ask, and the others stay readable. */
function asked(own: unknown): unknown {
    const { deeds } = (own ?? {}) as { deeds?: { destroy?: unknown } | null };
    return deeds?.destroy === 'alone' ? { ...(own as object), deeds: { ...deeds, destroy: 'ask' } } : own;
}

function readKept(value: unknown): Kept | null {
    const row = value as { place?: Partial<Record<'workspaceId' | 'of' | 'repo' | 'targetId', unknown>>; own?: unknown } | null, place = row?.place, own = readOwnRules(asked(row?.own));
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

export function deployRuleBook(file: string, audit: Pick<DeployAudit, 'append'>, keychain: Pick<Keychain, 'get' | 'set'>, wait = KEYCHAIN_MS): RuleBook {
    /** By workspace; `was`: the one before it, while a change is saved. Null: the keychain has none. Not there: it did not answer. */
    const marks = new Map<string, { readonly mark: string; readonly was: string | null } | null>();
    const inTime = <T>(asked: Promise<T>): Promise<T> => new Promise((ok, no) => { const timer = setTimeout(() => no(new Error('the keychain does not answer')), wait); void asked.then(ok, no).finally(() => clearTimeout(timer)); });
    const kept = (workspaceId: string, value: string): Promise<string | null> => inTime(keychain.set(nameOf(workspaceId), value)).then((done) => (done.ok ? null : done.reason), (error: unknown) => (error instanceof Error ? error.message : String(error)));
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
    const doubtOf = (all: readonly Kept[], workspaceId: string): RulesWhy | null => {
        const known = marks.get(workspaceId), mine = within(all, workspaceId);
        if (known === undefined) return 'keychain';
        if (known === null) return mine.length === 0 ? null : 'elsewhere';
        const mark = markOf(workspaceId, mine);
        return mark === known.mark ? null : mark === known.was ? 'stopped' : 'elsewhere';
    };
    const doubt = (workspaceId: string): RulesWhy | null => { const all = read(); return all === null ? 'file' : doubtOf(all, workspaceId); };
    /** The rules that count there. */
    const counted = (workspaceId: string): Kept[] | null => { const all = read(); return all !== null && doubtOf(all, workspaceId) === null ? within(all, workspaceId) : null; };
    const load = async (workspaceId: string): Promise<void> => {
        const answer = await inTime(keychain.get(nameOf(workspaceId))).catch(() => null);
        if (answer === null || answer.kind === 'unavailable') { marks.delete(workspaceId); return; }
        const [mark = '', was = null] = answer.kind === 'value' ? answer.value.split(' ') : [];
        marks.set(workspaceId, answer.kind === 'value' ? { mark, was } : null);
        // Genie ended after the file was written: what was pressed holds, and what was before it is over.
        if (was !== null && doubt(workspaceId) === null && await kept(workspaceId, mark) === null) marks.set(workspaceId, { mark, was: null });
    };
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const mine = last.then(work); last = mine.catch(() => undefined); return mine; };
    const ready = (workspaceId: string): Promise<void> => inTurn(() => load(workspaceId));
    for (const id of new Set((read() ?? []).map((k) => k.place.workspaceId))) void ready(id);
    const wrote = (workspaceId: string, result: string, target = JSON.stringify([workspaceId])): Promise<boolean> => audit.append({ actor: { kind: 'person' }, action: 'rules', result, target, workspaceId }).then(() => true, () => false);
    /** Both marks, the file, the new mark alone. When Genie ends on the way, the next start knows how far it was. */
    const keep = async (workspaceId: string, all: readonly Kept[], mine: readonly Kept[]): Promise<Done> => {
        const mark = markOf(workspaceId, mine), was = markOf(workspaceId, within(all, workspaceId));
        let why = await kept(workspaceId, `${mark} ${was}`);
        if (why === null) {
            try {
                mkdirSync(dirname(file), { recursive: true });
                writeFileSync(`${file}.tmp`, JSON.stringify({ rules: [...all.filter((k) => k.place.workspaceId !== workspaceId), ...mine] }, null, 2), { mode: 0o600 });
                renameOverSync(`${file}.tmp`, file);
            } catch (error) { why = error instanceof Error ? error.message : String(error); }
        }
        if (why !== null) {
            // As it was: with the mark it had, and none that anything else could have made.
            const known = marks.get(workspaceId);
            await kept(workspaceId, known?.mark ?? markOf(workspaceId, []));
            await wrote(workspaceId, `not kept: ${why}`);
            return { ok: false, reason: NOT_KEPT };
        }
        marks.set(workspaceId, { mark, was });
        if (await kept(workspaceId, mark) === null) marks.set(workspaceId, { mark, was: null });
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
        ready, doubt,
        found: (place) => { const all = read(), why = all === null ? null : doubtOf(all, place.workspaceId); return all === null || (why !== 'stopped' && why !== 'elsewhere') ? null : at(all, place) ?? {}; },
        own: (place) => { const all = counted(place.workspaceId); return all === null ? null : at(all, place) ?? {}; },
        set: (place, own, by, was) => inTurn(async () => {
            if (by.kind !== 'person') return { ok: false, reason: NOT_THE_PERSON };
            const wanted = readOwnRules(own);
            if (wanted === null) return { ok: false, reason: 'This is not a rule Genie knows.' };
            await load(place.workspaceId);
            const all = read(), why = doubt(place.workspaceId);
            if (all === null || why !== null) return { ok: false, reason: why === 'keychain' ? NO_KEYCHAIN : why === 'stopped' || why === 'elsewhere' ? GO_THROUGH : NOT_READ };
            const mine = within(all, place.workspaceId), now = at(mine, place) ?? {};
            if (was !== undefined && !sameRules(was, now)) return { ok: false, reason: 'These rules were changed somewhere else just now. This is how they are; set it again if you still want it.' };
            if (!await wrote(place.workspaceId, `was ${JSON.stringify(now)}, is ${JSON.stringify(wanted)}`, keyOf(place))) return { ok: false, reason: 'Genie could not write this down, so the rule is as it was.' };
            return keep(place.workspaceId, all, [...mine.filter((k) => keyOf(k.place) !== keyOf(place)), ...(some(wanted) ? [{ place, own: wanted }] : [])]);
        }),
        startAgain: (workspaceId, by) => inTurn(async () => {
            if (by.kind !== 'person') return { ok: false, reason: NOT_THE_PERSON };
            await load(workspaceId);
            const all = read(), why = doubt(workspaceId);
            if (why === null) return { ok: true };
            if (all === null || why === 'file' || why === 'keychain') return { ok: false, reason: why === 'keychain' ? NO_KEYCHAIN : NOT_READ };
            const mine = within(all, workspaceId), stays = mine.map(({ place, own }) => ({ place, own: looserOf(own).reduce((left, { rule }) => ownWithout(left, rule), own) })).filter(({ own }) => some(own));
            if (!await wrote(workspaceId, `gone through again, was ${JSON.stringify(mine)}, is ${JSON.stringify(stays)}`)) return { ok: false, reason: 'Genie could not write this down, so nothing was changed.' };
            return keep(workspaceId, all, stays);
        }),
    };
}
